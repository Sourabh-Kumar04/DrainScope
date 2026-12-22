"""Deterministic 2D diffusive-wave / Manning overland flow & Green-Ampt solver.

Operates on a regular square terrain patch grid (default 20 m cells) using:
- Green-Ampt infiltration driven by per-cell saturated hydraulic conductivity (K_sat),
  WorldCover impervious fraction, and antecedent soil moisture.
- 2D cardinal-face Manning overland routing with adaptive CFL time-stepping and
  upwind flux limiting for strict numerical stability and mass conservation.
- Finite-capacity OSM drain sinks (degraded by silt/clog %), excavated bioswale
  detention cells with elevated infiltration, and active pump discharge.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

import numpy as np


@dataclass(frozen=True)
class Hydro2DConfig:
    cell_size_m: float = 20.0
    duration_sec: float = 3600.0
    rainfall_mm_hr: float = 60.0
    hyetograph_mm_hr: Sequence[float] | None = None
    antecedent_moisture: float = 0.35  # 0.0 (dry) .. 1.0 (saturated)
    suction_head_m: float = 0.11
    effective_porosity: float = 0.36
    min_theta_deficit: float = 0.04
    manning_n_pervious: float = 0.075
    manning_n_impervious: float = 0.025
    manning_n_min: float = 0.012
    drain_capacity_mm_hr: float = 45.0
    drain_clog_pct: float = 0.0
    bioswale_depth_m: float = 0.45
    bioswale_ksat_mm_hr: float = 150.0
    pump_rate_lps: float = 450.0
    boundary_mode: Literal["open", "closed"] = "open"
    boundary_slope: float = 0.005
    dt_min_sec: float = 1.0
    dt_max_sec: float = 15.0
    snapshot_interval_sec: float | None = 900.0

    @classmethod
    def from_catchment_config(cls, cfg: dict, **overrides) -> Hydro2DConfig:
        """Build Hydro2DConfig from a catchment's externalized {slug}_config.json."""
        sb = cfg.get("sandbox") or {}
        hy = cfg.get("hydrology") or {}
        params = {
            "cell_size_m": float(sb.get("cell_size_m", 20.0)),
            "duration_sec": float(sb.get("storm_duration_sec", 3600.0)),
            "rainfall_mm_hr": float(hy.get("default_rainfall_mm_hr", 60.0)),
            "suction_head_m": float(sb.get("suction_head_m", 0.11)),
            "effective_porosity": float(sb.get("effective_porosity", 0.36)),
            "min_theta_deficit": float(sb.get("min_theta_deficit", 0.04)),
            "manning_n_pervious": float(sb.get("manning_n_pervious", 0.075)),
            "manning_n_impervious": float(sb.get("manning_n_impervious", 0.025)),
            "drain_capacity_mm_hr": float(sb.get("drain_capacity_mm_hr", 45.0)),
            "bioswale_depth_m": float(sb.get("bioswale_depth_m", 0.45)),
            "bioswale_ksat_mm_hr": float(sb.get("k_bioswale_mm_hr", 150.0)),
            "pump_rate_lps": float(sb.get("pump_rate_lps", 450.0)),
        }
        params.update({k: v for k, v in overrides.items() if v is not None})
        return cls(**params)


@dataclass(frozen=True)
class Hydro2DResult:
    final_depth_m: np.ndarray
    max_depth_m: np.ndarray
    peak_depth_cm: float
    mean_depth_cm: float
    rainfall_input_kl: float
    infiltrated_kl: float
    drained_kl: float
    pumped_kl: float
    outflow_kl: float
    ponded_kl: float
    mass_balance_error_pct: float
    steps_executed: int
    snapshots: list[dict] = field(default_factory=list)


def _rainfall_at_time(cfg: Hydro2DConfig, t_sec: float) -> float:
    if cfg.hyetograph_mm_hr is None or len(cfg.hyetograph_mm_hr) == 0:
        return max(0.0, float(cfg.rainfall_mm_hr))
    n = len(cfg.hyetograph_mm_hr)
    frac = min(max(t_sec / max(cfg.duration_sec, 1e-6), 0.0), 0.999999)
    idx = int(frac * n)
    return max(0.0, float(cfg.hyetograph_mm_hr[idx]))


def run_hydro_2d(
    elevation_m: np.ndarray,
    impervious_frac: np.ndarray,
    ksat_mm_hr: np.ndarray,
    manning_n: np.ndarray | None = None,
    drain_mask: np.ndarray | None = None,
    bioswale_mask: np.ndarray | None = None,
    pump_mask: np.ndarray | None = None,
    config: Hydro2DConfig | None = None,
) -> Hydro2DResult:
    """Run a deterministic 2D overland runoff, infiltration, and drainage simulation."""
    cfg = config or Hydro2DConfig()
    elev = np.asarray(elevation_m, dtype=np.float64)
    if elev.ndim != 2 or elev.shape[0] < 2 or elev.shape[1] < 2:
        raise ValueError("elevation_m must be a 2D array with shape >= (2, 2)")

    ny, nx = elev.shape
    dx = float(cfg.cell_size_m)
    cell_area = dx * dx

    imp = np.clip(np.asarray(impervious_frac, dtype=np.float64), 0.0, 1.0)
    ksat = np.maximum(np.asarray(ksat_mm_hr, dtype=np.float64), 0.0)
    if imp.shape != elev.shape or ksat.shape != elev.shape:
        raise ValueError("impervious_frac and ksat_mm_hr must match elevation_m shape")

    if manning_n is None:
        n_grid = cfg.manning_n_pervious - (cfg.manning_n_pervious - cfg.manning_n_impervious) * imp
    else:
        n_grid = np.maximum(np.asarray(manning_n, dtype=np.float64), cfg.manning_n_min)
        if n_grid.shape != elev.shape:
            raise ValueError("manning_n must match elevation_m shape")

    drains = (
        np.zeros((ny, nx), dtype=bool)
        if drain_mask is None
        else np.asarray(drain_mask, dtype=bool)
    )
    swales = (
        np.zeros((ny, nx), dtype=bool)
        if bioswale_mask is None
        else np.asarray(bioswale_mask, dtype=bool)
    )
    pumps = (
        np.zeros((ny, nx), dtype=bool)
        if pump_mask is None
        else np.asarray(pump_mask, dtype=bool)
    )

    # Excavate bioswale storage depth and elevate infiltration capacity on swale cells
    bed = elev - np.where(swales, max(0.0, float(cfg.bioswale_depth_m)), 0.0)
    ksat_eff_m_s = (
        np.where(swales, np.maximum(ksat, float(cfg.bioswale_ksat_mm_hr)), ksat)
        / 3_600_000.0
    )
    perv_eff = np.where(swales, 1.0, 1.0 - imp)

    # Green-Ampt soil moisture deficit
    amc = min(max(float(cfg.antecedent_moisture), 0.0), 1.0)
    theta_deficit = max(cfg.min_theta_deficit, cfg.effective_porosity * (1.0 - amc))
    psi_dtheta = max(0.0, float(cfg.suction_head_m)) * theta_deficit

    # Drain & pump parameters
    clog_factor = 1.0 - min(max(float(cfg.drain_clog_pct), 0.0), 100.0) / 100.0
    drain_rate_m_s = max(0.0, float(cfg.drain_capacity_mm_hr)) * clog_factor / 3_600_000.0
    n_pump_cells = int(np.sum(pumps))
    pump_rate_m_s = (
        (max(0.0, float(cfg.pump_rate_lps)) / 1000.0) / (n_pump_cells * cell_area)
        if n_pump_cells > 0
        else 0.0
    )

    perimeter = np.zeros((ny, nx), dtype=bool)
    perimeter[0, :] = True
    perimeter[-1, :] = True
    perimeter[:, 0] = True
    perimeter[:, -1] = True
    sqrt_b_slope = float(np.sqrt(max(cfg.boundary_slope, 1e-6)))

    # Precompute face roughness inverses and reusable workspace buffers
    n_x = 0.5 * (n_grid[:, :-1] + n_grid[:, 1:])
    n_y = 0.5 * (n_grid[:-1, :] + n_grid[1:, :])
    inv_n_x = 1.0 / n_x
    inv_n_y = 1.0 / n_y
    inv_min_n = 1.0 / float(np.min(n_grid))
    inv_dx = 1.0 / dx
    has_drains = bool(drain_rate_m_s > 0.0 and np.any(drains))
    total_out = np.zeros((ny, nx), dtype=np.float64)

    # State variables
    h = np.zeros((ny, nx), dtype=np.float64)
    max_h = np.zeros((ny, nx), dtype=np.float64)
    cum_infil = np.full((ny, nx), 1e-4, dtype=np.float64)

    total_rain_m3 = 0.0
    total_infil_m3 = 0.0
    total_drained_m3 = 0.0
    total_pumped_m3 = 0.0
    total_outflow_m3 = 0.0

    t = 0.0
    steps = 0
    next_snap = cfg.snapshot_interval_sec if cfg.snapshot_interval_sec else None
    snapshots: list[dict] = []

    while t < cfg.duration_sec - 1e-9:
        # Adaptive CFL time step bounded by [dt_min, dt_max]
        wse = bed + h
        sx_max = float(np.max(np.abs(wse[:, :-1] - wse[:, 1:]))) * inv_dx
        sy_max = float(np.max(np.abs(wse[:-1, :] - wse[1:, :]))) * inv_dx
        s_max = max(sx_max, sy_max, 1e-6)
        h_max = float(np.max(h))
        v_est = inv_min_n * (max(h_max, 1e-4) ** (2.0 / 3.0)) * (s_max ** 0.5)
        dt_cfl = 0.35 * dx / max(v_est, 0.25)
        dt = min(max(dt_cfl, cfg.dt_min_sec), cfg.dt_max_sec, cfg.duration_sec - t)

        # 1. Rainfall forcing
        rain_mm_hr = _rainfall_at_time(cfg, t)
        rain_m = (rain_mm_hr / 3_600_000.0) * dt
        if rain_m > 0.0:
            h += rain_m
            total_rain_m3 += rain_m * cell_area * (ny * nx)

        # 2. Green-Ampt infiltration (capped at 8*K_sat to avoid initial singularity)
        f_cap = np.minimum(ksat_eff_m_s * (1.0 + psi_dtheta / cum_infil), 8.0 * ksat_eff_m_s)
        infil = np.minimum(h, perv_eff * f_cap * dt)
        h -= infil
        cum_infil += infil
        total_infil_m3 += float(np.sum(infil)) * cell_area

        # 3. OSM drain conveyance sink
        if has_drains:
            drained = np.where(drains, np.minimum(h, drain_rate_m_s * dt), 0.0)
            h -= drained
            total_drained_m3 += float(np.sum(drained)) * cell_area

        # 4. Active pump discharge sink
        if pump_rate_m_s > 0.0:
            pumped = np.where(pumps, np.minimum(h, pump_rate_m_s * dt), 0.0)
            h -= pumped
            total_pumped_m3 += float(np.sum(pumped)) * cell_area

        # 5. 2D Manning diffusive-wave overland routing (strictly conservative)
        wse = bed + h

        # X-direction faces (left -> right positive)
        dw_x = wse[:, :-1] - wse[:, 1:]
        h_up_x = np.where(dw_x >= 0.0, h[:, :-1], h[:, 1:])
        q_x_mag = inv_n_x * np.power(np.maximum(h_up_x, 0.0), 5.0 / 3.0) * np.sqrt(np.abs(dw_x) * inv_dx)
        dh_x_mag = np.minimum(q_x_mag * (dt * inv_dx), 0.25 * np.abs(dw_x))
        dh_x = np.where(dw_x >= 0.0, dh_x_mag, -dh_x_mag)

        # Y-direction faces (top -> bottom positive)
        dw_y = wse[:-1, :] - wse[1:, :]
        h_up_y = np.where(dw_y >= 0.0, h[:-1, :], h[1:, :])
        q_y_mag = inv_n_y * np.power(np.maximum(h_up_y, 0.0), 5.0 / 3.0) * np.sqrt(np.abs(dw_y) * inv_dx)
        dh_y_mag = np.minimum(q_y_mag * (dt * inv_dx), 0.25 * np.abs(dw_y))
        dh_y = np.where(dw_y >= 0.0, dh_y_mag, -dh_y_mag)

        # Limit total outgoing volume per cell to <= 0.9 * h
        total_out.fill(0.0)
        total_out[:, :-1] += np.maximum(dh_x, 0.0)
        total_out[:, 1:] += np.maximum(-dh_x, 0.0)
        total_out[:-1, :] += np.maximum(dh_y, 0.0)
        total_out[1:, :] += np.maximum(-dh_y, 0.0)

        scale = np.where(total_out > 1e-12, np.minimum(1.0, 0.9 * h / np.maximum(total_out, 1e-12)), 1.0)
        dh_x = np.where(dh_x >= 0.0, dh_x * scale[:, :-1], dh_x * scale[:, 1:])
        dh_y = np.where(dh_y >= 0.0, dh_y * scale[:-1, :], dh_y * scale[1:, :])

        # Apply conservative face exchanges
        h[:, :-1] -= dh_x
        h[:, 1:] += dh_x
        h[:-1, :] -= dh_y
        h[1:, :] += dh_y
        np.maximum(h, 0.0, out=h)

        # 6. Open-boundary Manning free outfall
        if cfg.boundary_mode == "open":
            q_out = (1.0 / n_grid) * np.power(h, 5.0 / 3.0) * sqrt_b_slope
            dh_out = np.where(perimeter, np.minimum(h, q_out * (dt / dx)), 0.0)
            h -= dh_out
            total_outflow_m3 += float(np.sum(dh_out)) * cell_area

        np.maximum(max_h, h, out=max_h)
        t += dt
        steps += 1

        if next_snap is not None and t >= next_snap - 1e-6:
            snapshots.append(
                {
                    "t_sec": round(t, 1),
                    "rainfall_mm_hr": round(rain_mm_hr, 2),
                    "peak_depth_cm": round(float(np.max(h)) * 100.0, 2),
                    "ponded_kl": round(float(np.sum(h)) * cell_area, 3),
                    "infiltrated_kl": round(total_infil_m3, 3),
                    "drained_kl": round(total_drained_m3 + total_pumped_m3, 3),
                }
            )
            next_snap += cfg.snapshot_interval_sec

    ponded_m3 = float(np.sum(h)) * cell_area
    accounted_m3 = (
        total_infil_m3 + total_drained_m3 + total_pumped_m3 + total_outflow_m3 + ponded_m3
    )
    mass_err_pct = (
        abs(total_rain_m3 - accounted_m3) / total_rain_m3 * 100.0
        if total_rain_m3 > 1e-9
        else 0.0
    )

    return Hydro2DResult(
        final_depth_m=h,
        max_depth_m=max_h,
        peak_depth_cm=round(float(np.max(max_h)) * 100.0, 2),
        mean_depth_cm=round(float(np.mean(h)) * 100.0, 2),
        rainfall_input_kl=round(total_rain_m3, 3),
        infiltrated_kl=round(total_infil_m3, 3),
        drained_kl=round(total_drained_m3, 3),
        pumped_kl=round(total_pumped_m3, 3),
        outflow_kl=round(total_outflow_m3, 3),
        ponded_kl=round(ponded_m3, 3),
        mass_balance_error_pct=round(mass_err_pct, 6),
        steps_executed=steps,
        snapshots=snapshots,
    )

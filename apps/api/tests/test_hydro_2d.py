import numpy as np

from app.services.hydro_2d import Hydro2DConfig, run_hydro_2d


def _bowl_terrain(size: int = 16) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Synthetic depression bowl mimicking an urban road underpass surrounded by slopes."""
    y, x = np.mgrid[0:size, 0:size]
    cy, cx = (size - 1) / 2.0, (size - 1) / 2.0
    dist = np.hypot(x - cx, y - cy)
    elev = 210.0 + 0.35 * dist
    imp = np.full((size, size), 0.75, dtype=np.float64)
    ksat = np.full((size, size), 12.0, dtype=np.float64)
    return elev, imp, ksat


def test_mass_conservation_open_and_closed_boundaries():
    elev, imp, ksat = _bowl_terrain()
    drains = np.zeros_like(elev, dtype=bool)
    drains[7:9, 7:9] = True

    for mode in ("closed", "open"):
        res = run_hydro_2d(
            elev,
            imp,
            ksat,
            drain_mask=drains,
            config=Hydro2DConfig(
                rainfall_mm_hr=65.0,
                duration_sec=1800.0,
                boundary_mode=mode,
            ),
        )
        assert res.rainfall_input_kl > 0.0
        assert res.mass_balance_error_pct < 0.01
        assert np.all(res.final_depth_m >= 0.0)


def test_monotonicity_rainfall_and_drain_clogging():
    elev, imp, ksat = _bowl_terrain()
    drains = np.zeros_like(elev, dtype=bool)
    drains[6:10, 6:10] = True

    low_rain = run_hydro_2d(
        elev, imp, ksat, drain_mask=drains,
        config=Hydro2DConfig(rainfall_mm_hr=30.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    high_rain = run_hydro_2d(
        elev, imp, ksat, drain_mask=drains,
        config=Hydro2DConfig(rainfall_mm_hr=90.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    assert high_rain.peak_depth_cm > low_rain.peak_depth_cm
    assert high_rain.ponded_kl > low_rain.ponded_kl

    clean_drain = run_hydro_2d(
        elev, imp, ksat, drain_mask=drains,
        config=Hydro2DConfig(rainfall_mm_hr=70.0, drain_clog_pct=0.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    clogged_drain = run_hydro_2d(
        elev, imp, ksat, drain_mask=drains,
        config=Hydro2DConfig(rainfall_mm_hr=70.0, drain_clog_pct=85.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    assert clogged_drain.drained_kl < clean_drain.drained_kl
    assert clogged_drain.peak_depth_cm > clean_drain.peak_depth_cm


def test_interventions_reduce_ponding_monotonically():
    elev, imp, ksat = _bowl_terrain()
    base = run_hydro_2d(
        elev, imp, ksat,
        config=Hydro2DConfig(rainfall_mm_hr=75.0, duration_sec=1800.0, boundary_mode="closed"),
    )

    # Higher soil K_sat increases infiltration and reduces ponding
    sandy = run_hydro_2d(
        elev, imp, np.full_like(ksat, 45.0),
        config=Hydro2DConfig(rainfall_mm_hr=75.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    assert sandy.infiltrated_kl > base.infiltrated_kl
    assert sandy.ponded_kl < base.ponded_kl

    # Bioswales & pumps reduce residual ponded volume
    swales = np.zeros_like(elev, dtype=bool)
    swales[6:10, 6:10] = True
    with_swales = run_hydro_2d(
        elev, imp, ksat, bioswale_mask=swales,
        config=Hydro2DConfig(rainfall_mm_hr=75.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    assert with_swales.infiltrated_kl > base.infiltrated_kl
    assert with_swales.ponded_kl < base.ponded_kl

    pumps = np.zeros_like(elev, dtype=bool)
    pumps[7:9, 7:9] = True
    with_pumps = run_hydro_2d(
        elev, imp, ksat, pump_mask=pumps,
        config=Hydro2DConfig(rainfall_mm_hr=75.0, duration_sec=1800.0, boundary_mode="closed"),
    )
    assert with_pumps.pumped_kl > 0.0
    assert with_pumps.peak_depth_cm < base.peak_depth_cm


def test_deterministic_repeatability_and_hyetograph():
    elev, imp, ksat = _bowl_terrain(12)
    cfg = Hydro2DConfig(
        hyetograph_mm_hr=[20.0, 85.0, 110.0, 35.0],
        duration_sec=1800.0,
        snapshot_interval_sec=600.0,
    )
    r1 = run_hydro_2d(elev, imp, ksat, config=cfg)
    r2 = run_hydro_2d(elev, imp, ksat, config=cfg)

    assert np.array_equal(r1.final_depth_m, r2.final_depth_m)
    assert r1.peak_depth_cm == r2.peak_depth_cm
    assert r1.mass_balance_error_pct < 0.01
    assert len(r1.snapshots) == 3

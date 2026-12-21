from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

from app import dependencies
from app.routers.catchments import router as catchments_router


@pytest.fixture
def oidc_tokens(monkeypatch):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()
    settings = SimpleNamespace(
        oidc_issuer="https://identity.example.test/",
        oidc_audience="drainscope-api",
        oidc_jwks_url="https://identity.example.test/.well-known/jwks.json",
        oidc_workspace_claim="workspace_id",
        app_env="production",
    )

    class FakeJwksClient:
        def get_signing_key_from_jwt(self, _token):
            return SimpleNamespace(key=public_key)

    monkeypatch.setattr(dependencies, "get_settings", lambda: settings)
    monkeypatch.setattr(dependencies, "_jwks_client", lambda _url: FakeJwksClient())

    def encode(**overrides):
        now = datetime.now(UTC)
        claims = {
            "sub": "user-123",
            "iss": settings.oidc_issuer,
            "aud": settings.oidc_audience,
            "iat": now,
            "exp": now + timedelta(minutes=5),
            "workspace_id": "south-delhi",
        }
        claims.update(overrides)
        return jwt.encode(
            claims, private_key, algorithm="RS256", headers={"kid": "test-key"}
        )

    return settings, encode


def test_verified_token_provides_workspace_principal(oidc_tokens):
    _, encode = oidc_tokens
    credentials = SimpleNamespace(scheme="Bearer", credentials=encode())

    principal = dependencies.get_workspace_principal(credentials)

    assert principal.subject == "user-123"
    assert principal.workspace_id == "south-delhi"
    assert (
        dependencies.authorize_workspace_path("south-delhi", principal) == "south-delhi"
    )


@pytest.mark.parametrize(
    "claims",
    [
        {"iss": "https://attacker.example.test/"},
        {"aud": "another-api"},
        {"exp": datetime.now(UTC) - timedelta(seconds=30)},
    ],
)
def test_rejects_wrong_issuer_audience_or_expired_token(oidc_tokens, claims):
    _, encode = oidc_tokens
    credentials = SimpleNamespace(scheme="Bearer", credentials=encode(**claims))

    with pytest.raises(HTTPException) as error:
        dependencies.get_workspace_principal(credentials)

    assert error.value.status_code == 401


def test_rejects_missing_bearer_token(oidc_tokens):
    with pytest.raises(HTTPException) as error:
        dependencies.get_workspace_principal(None)
    assert error.value.status_code == 401


def test_rejects_invalid_signature(oidc_tokens):
    _, encode = oidc_tokens
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    token = jwt.encode(
        {
            "sub": "user-123",
            "iss": "https://identity.example.test/",
            "aud": "drainscope-api",
            "iat": datetime.now(UTC),
            "exp": datetime.now(UTC) + timedelta(minutes=5),
            "workspace_id": "south-delhi",
        },
        other_key,
        algorithm="RS256",
        headers={"kid": "test-key"},
    )
    assert token != encode()
    credentials = SimpleNamespace(scheme="Bearer", credentials=token)

    with pytest.raises(HTTPException) as error:
        dependencies.get_workspace_principal(credentials)

    assert error.value.status_code == 401


def test_rejects_token_without_workspace_claim(oidc_tokens):
    _, encode = oidc_tokens
    credentials = SimpleNamespace(
        scheme="Bearer", credentials=encode(workspace_id=None)
    )

    with pytest.raises(HTTPException) as error:
        dependencies.get_workspace_principal(credentials)

    assert error.value.status_code == 403


def test_workspace_path_must_match_verified_claim(oidc_tokens):
    _, encode = oidc_tokens
    principal = dependencies.get_workspace_principal(
        SimpleNamespace(scheme="Bearer", credentials=encode())
    )

    with pytest.raises(HTTPException) as error:
        dependencies.authorize_workspace_path("another-workspace", principal)
    assert error.value.status_code == 403


def test_unconfigured_development_uses_default_workspace(monkeypatch):
    settings = SimpleNamespace(
        oidc_issuer="", oidc_audience="", oidc_jwks_url="", app_env="development"
    )
    monkeypatch.setattr(dependencies, "get_settings", lambda: settings)

    principal = dependencies.get_workspace_principal(None)

    assert principal.workspace_id == "default"


def test_production_compute_fails_closed_without_oidc(monkeypatch):
    production_settings = SimpleNamespace(
        oidc_issuer="",
        oidc_audience="",
        oidc_jwks_url="",
        oidc_workspace_claim="workspace_id",
        app_env="production",
    )
    monkeypatch.setattr(dependencies, "get_settings", lambda: production_settings)

    with pytest.raises(HTTPException) as error:
        dependencies.get_workspace_principal(None)
    assert error.value.status_code == 503


def test_costly_catchment_routes_require_workspace_identity():
    from app.routers.insights import router as insights_router
    from app.routers.street import router as street_router

    protected_catchment_paths = {
        "/{slug}/ablation",
        "/{slug}/calibrate",
        "/street/depth-flood",
        "/{slug}/incidents",
        "/{slug}/incidents/report",
        "/{slug}/incidents/reports",
        "/{slug}/zones/{zone_id}/terrain-patch",
        "/{slug}/zones/{zone_id}/brief",
        "/{slug}/zones/{zone_id}/brief/pdf",
    }
    protected_insights_paths = {
        "/{slug}/scenarios/compare",
        "/{slug}/export",
        "/{slug}/search",
        "/{slug}/zones/{zone_id}/history",
    }
    catchment_routes = {
        route.path.removeprefix("/v1/catchments"): route
        for route in catchments_router.routes
    }
    insights_routes = {
        route.path.removeprefix("/v1/catchments"): route
        for route in insights_router.routes
    }
    street_routes = {
        route.path.removeprefix("/v1/street"): route
        for route in street_router.routes
    }

    checks = [
        *((path, catchment_routes[path]) for path in protected_catchment_paths),
        *((path, insights_routes[path]) for path in protected_insights_paths),
        ("/depth-flood", street_routes["/depth-flood"]),
    ]
    for path, route in checks:
        assert any(
            dependency.call
            in {
                dependencies.get_workspace_id,
                dependencies.get_workspace_principal,
                dependencies.get_incident_reviewer,
            }
            for dependency in route.dependant.dependencies
        ), f"{path} must use verified workspace identity"

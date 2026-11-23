"""The policy version users accept must be the version the policy pages show."""

import re
from pathlib import Path

import pytest

from app.application.consent_service import CURRENT_VERSIONS

LEGAL_PAGE = Path(__file__).resolve().parents[2] / "frontend" / "src" / "components" / "LegalPage.tsx"


@pytest.mark.skipif(not LEGAL_PAGE.exists(), reason="frontend source not present in this copy")
def test_accepted_versions_match_the_published_policies():
    published = re.search(r'const POLICY_VERSION = "([^"]+)"', LEGAL_PAGE.read_text(encoding="utf-8")).group(1)
    assert CURRENT_VERSIONS == {"terms_of_service": published, "privacy_policy": published}


@pytest.mark.skipif(not LEGAL_PAGE.exists(), reason="frontend source not present in this copy")
def test_policies_state_the_adult_only_rule_and_minor_handling():
    text = LEGAL_PAGE.read_text(encoding="utf-8")
    assert "at least 18 years old" in text
    assert "does not knowingly collect personal information from anyone under 13" in text
    assert "parent or guardian" in text

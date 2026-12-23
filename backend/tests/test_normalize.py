import pytest

from shoppy.sync.ops import normalize_name


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Käse", "kaese"),
        ("  Hähnchen   Brust ", "haehnchen brust"),
        ("MILCH", "milch"),
        ("Straße", "strasse"),
        ("Crème fraîche", "creme fraiche"),
    ],
)
def test_normalize_equal(a, b):
    assert normalize_name(a) == normalize_name(b)


def test_normalize_distinguishes_products():
    assert normalize_name("Milch") != normalize_name("Milch laktosefrei")

"""
Which index a holding most likely follows, guessed from its name, ticker and ISIN. The guess only
picks the starting value of "Moves like"; the user's own choice always wins.
"""

import re

from .market_data import DEFAULT_BENCHMARK

_KNOWN_TICKERS: dict[str, frozenset[str]] = {
    "all_world": frozenset({"VWCE", "VWRL", "VWRA", "VWRP", "VT", "SPYY", "IUSQ", "SSAC", "ACWI", "FWRA", "FWIA", "WEBG", "WEBN"}),
    "world": frozenset({"EUNL", "IWDA", "SWDA", "SWRD", "URTH", "VEVE", "VGVF", "VHVG", "XDWD", "LCWD", "HMWO", "IQQW"}),
    "sp500": frozenset({
        "CSPX", "SXR8", "VUSA", "VUAA", "VUAG", "SPY", "VOO", "IVV", "VTI", "SPY5", "SPYL", "IUSA", "CSP1",
        "CNDX", "SXRV", "EQQQ", "EQAC", "QQQ",
    }),
    "europe": frozenset({"VGK", "VEUR", "VWCG", "VERE", "MEUD", "EXSA", "IMAE", "SMEA", "CEU"}),
    "emerging": frozenset({"EIMI", "EMIM", "IEMA", "IS3N", "EUNM", "VFEM", "VFEA", "VWO", "XMME", "AEEM"}),
    "pacific": frozenset({"VPL", "VAPX", "CPXJ", "SJPA", "IJPA", "VJPN", "VJPA", "EWJ"}),
}

# Checked in this order: "All-World" and "Emerging Europe" must not be caught by a wider word.
_NAME_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("emerging", re.compile(r"\bEMERGING\b|\bEM\b|\bEM IMI\b")),
    ("all_world", re.compile(r"\bALL[- ]?WORLD\b|\bALL[- ]COUNTRY\b|\bACWI\b|\bGLOBAL ALL[- ]CAP\b")),
    ("pacific", re.compile(r"\bPACIFIC\b|\bJAPAN\b|\bNIKKEI\b|\bTOPIX\b")),
    ("europe", re.compile(r"\bEUROPE\b|\bSTOXX\b|\bEUROZONE\b|\bEMU\b|\bDAX\b|\bCAC 40\b|\bFTSE 100\b")),
    ("sp500", re.compile(r"\bS&P ?500\b|\bNASDAQ[- ]?100\b|\bMSCI USA\b|\bRUSSELL [123]000\b|\bUS TOTAL\b|\bTOTAL STOCK MARKET\b")),
    ("world", re.compile(r"\bMSCI WORLD\b|\bDEVELOPED\b")),
]
# "MSCI World ex USA" is not a US fund.
_EXCLUDED_REGION = re.compile(r"\bEX[- .]+\w+")
_FUND_NAME = re.compile(r"\bETFS?\b|\bUCITS\b|\bISHARES\b|\bVANGUARD\b|\bXTRACKERS\b|\bAMUNDI\b|\bINVESCO\b|\bSPDR\b|\bLYXOR\b|\bINDEX\b")

_EUROPEAN_ISIN = frozenset({"AT", "BE", "CH", "CZ", "DE", "DK", "ES", "FI", "FR", "GB", "GR", "HU", "IT", "NL", "NO", "PL", "PT", "SE"})


def guess_moves_like(name: str | None, ticker: str | None = None, isin: str | None = None) -> str:
    """A key of market_data.BENCHMARKS. `ticker` may be T212's raw one (VWCEd_EQ, AAPL_US_EQ)."""
    raw_ticker = (ticker or "").strip()
    # The lowercase letter before _EQ is T212's mark for the exchange, not part of the ticker.
    base_ticker = re.sub(r"[a-z]$", "", raw_ticker.split("_", 1)[0]) if "_" in raw_ticker else raw_ticker
    title = _EXCLUDED_REGION.sub("", (name or "").upper())

    # A name typed on its own is often the ticker.
    for key, tickers in _KNOWN_TICKERS.items():
        if base_ticker.upper() in tickers or title.strip() in tickers:
            return key
    for key, pattern in _NAME_PATTERNS:
        if pattern.search(title):
            return key

    # From here on it is a single company, or a fund on something else (gold, a sector, bonds).
    if _FUND_NAME.search(title):
        return DEFAULT_BENCHMARK
    country = (isin or "").strip().upper()[:2]
    if country == "US":
        return "sp500"
    if country == "JP":
        return "pacific"
    if country in _EUROPEAN_ISIN:
        return "europe"
    # Irish and Luxembourg ISINs are mostly funds, and a missing one says nothing.
    if "_US_" in raw_ticker:
        return "sp500"
    return DEFAULT_BENCHMARK

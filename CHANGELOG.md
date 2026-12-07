# Changelog

## v3.1.0 — Reliability & Efficiency Update

- Refined cross-midnight session statistics and daylight-saving-time comparisons.
- Improved CSV parsing, cache validation and reuse between widget sizes.
- Refined five sharing templates in square and portrait formats.
- Added suspicious-session warnings without modifying raw data.
- Restricted report navigation and local action handling.
- Retained optional local performance diagnostics.

Regression tests passed in Asia/Shanghai and America/New_York. The maintainer confirmed normal operation on iPhone. Quantitative battery consumption has not been measured. Known limitations include concurrent local cache writes and ambiguous ordering of events with identical timestamps.

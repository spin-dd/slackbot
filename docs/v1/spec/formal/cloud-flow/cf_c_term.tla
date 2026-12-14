---- MODULE cf_c_term ----
(* 陽性対照: 見回りをしない（cloud.md:52-56 を壊す）。止まった依頼が動いている状態のまま残り続ける。何も起きない状態は行き止まりにせず同じ状態に留まる形にして、Termination だけを検査する *)
EXTENDS cfs
NextStay == NextCore \/UNCHANGED vars
SpecStay == Init /\[][NextStay]_vars /\Fair
====

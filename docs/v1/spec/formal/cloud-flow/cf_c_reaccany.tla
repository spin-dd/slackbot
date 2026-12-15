---- MODULE cf_c_reaccany ----
(* 陽性対照: 作業を頼むコメントを付けられずに失敗した発言の再送も、新しい依頼として受け付け直す（G1・G4 の「コメントを付けた後に作業を頼むコメントを付けられずに失敗した発言は受け付け直さない」
   cloud.md:126・:417・G4-23 を壊す）。TerminalStable だけを検査する *)
EXTENDS cfs
ReacceptAnyFail(r) == st[r] = FAIL
====

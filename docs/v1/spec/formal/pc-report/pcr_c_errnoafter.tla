---- MODULE pcr_c_errnoafter ----
(* 陽性対照（AfterNeedsLaunch）: エラーで終わったが結果のコメントが付いた承認・正常に終わったが結果のコメントが付かなかった承認を、作業の前のままにする（F8-91・F8-95）。 *)
EXTENDS pc_report
Mut == "errnoafter"
====

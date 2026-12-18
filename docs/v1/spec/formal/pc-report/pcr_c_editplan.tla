---- MODULE pcr_c_editplan ----
(* 陽性対照（PhaseOrder の計画の修正の側）: 作業の後の、承認の言葉だけでない発言を、続きの依頼にせず計画の修正の依頼として受け付ける。受け付けた時点が作業の後。 *)
EXTENDS pc_report
Mut == "editplan"
====

---- MODULE pcr_c_beforefollow ----
(* 陽性対照（PhaseOrder の続きの依頼の側）: 作業の前の、承認の言葉だけでない発言を、計画の修正の依頼にせず続きの依頼として受け付ける。受け付けた時点が作業の後でない。 *)
EXTENDS pc_report
Mut == "beforefollow"
====

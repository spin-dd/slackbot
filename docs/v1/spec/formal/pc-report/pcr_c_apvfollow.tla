---- MODULE pcr_c_apvfollow ----
(* 陽性対照（ApproveWordIsApproval）: 作業の後の承認の言葉だけの発言を、承認にせず続きの依頼として受ける（Q-S-089 より前の分け方）。 *)
EXTENDS pc_report
Mut == "apvfollow"
====

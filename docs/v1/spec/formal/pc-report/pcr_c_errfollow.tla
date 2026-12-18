---- MODULE pcr_c_errfollow ----
(* 陽性対照（FollowOnlyAfter）: 起動できなかった承認（エラーで終わり結果のコメントも無い）の後の承認を、続きの依頼として受け付ける。作業の前のままなのに続きの依頼になる。 *)
EXTENDS pc_report
Mut == "errfollow"
====

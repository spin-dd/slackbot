---- MODULE pcr_c_recordlaunch ----
(* 陽性対照（NoStaleLaunch）: 承認した計画を、受け付けた時でなく起動の直前に記録する。読み直しが常に一致し、受け付けた後に変わった計画で作業を始めるはず。 *)
EXTENDS pc_report
====

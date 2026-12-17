---- MODULE pcr_r_retry ----
(* 到達の確かめ: 起動できず失敗した承認の後に、同じスレッドの承認が作業の前として受け付けられる（届いたら NoRetryApprove が破れる）。 *)
EXTENDS pc_report
====

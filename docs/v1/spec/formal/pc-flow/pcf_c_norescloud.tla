---- MODULE pcf_c_norescloud ----
(* 陽性対照: cloud で `claude --cloud` が終わったら失敗にする（F2「エラー」request.md:306-307・F2-8 を壊す）。CloudNoResultNotFail だけを検査する *)
EXTENDS pcf
====

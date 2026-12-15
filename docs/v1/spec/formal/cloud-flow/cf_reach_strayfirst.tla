---- MODULE cf_reach_strayfirst ----
(* 到達の確かめ G2-11（cloud.md:309。第三者が印を写したコメントで作られた実行の終わりの知らせが、作業中の依頼がいるうちに先に届き、
   そのあとに届いた作業の実行の終わりの知らせで結果を返す。第三者の印の付いたコメントもある）。
   先に届いた知らせは状態を変えない（StrayIgnore が真）ので、依頼は作業中のまま、あとの知らせで結果を返した状態に届く。
   sw は、無関係な実行の知らせが届いた時点で作業中の依頼がいたかを覚える（この確かめの中だけの変数） *)
EXTENDS cfs
VARIABLE sw
varsSW == <<vars, sw>>
InitSW == Init /\sw = FALSE
NextSW == Next /\(sw' = IF (strays = 0) /\(strays' = 1) /\(\E m \in Msgs : st[m] = WORK) THEN TRUE ELSE sw)
SpecSW == InitSW /\[][NextSW]_varsSW /\Fair
NoStrayFirstDone == ~(sw /\(\E m \in Msgs : (st[m] = DONE) /\fake[m]))
====

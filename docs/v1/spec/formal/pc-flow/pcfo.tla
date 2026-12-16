---- MODULE pcfo ----
(* 周 20: 結果のコメントの印の取り違え（request.md:83・:86・F3-6・F3-13）を調べる構成。pcf の Spec に、課題に「その依頼自身の結果ではない、印の付いたコメント」が付く歩 OthPost を足す。
   othp[r]: 依頼 r の課題に、前の依頼の印の付いたコメント（:83）か、bot が自分で付けたコメント（課題の本文・続きの依頼のコメント）で印を含むもの（:86）が付いている。
   どちらも「依頼 r の印の付いた、実行が書いたコメント」ではない（posted[r] を立てない）。結果として返してよいのは posted[r] だけ（:77）。
   依頼 2 件（m1 の新しい依頼と、同じ課題の続きの依頼 m2）。Msgs に入れた依頼だけ動く。cfg で Result <- ResultOthCounts と置き換えた形（そのコメントも結果のコメントにする）を陽性対照にする。 *)
EXTENDS pcf
VARIABLE othp
varsO == <<vars, othp>>
SetM12 == { M1, M2 }
InitO == Init /\othp = [m \in Msgs |-> FALSE]

OthPost(r) ==
  /\~othp[r]
  /\st[r] \in { WROTE, RUN }
  /\othp' = [othp EXCEPT ![r] = TRUE]
  /\UNCHANGED vars

NextO == (Next /\UNCHANGED othp) \/(\E r \in Msgs : OthPost(r))
SpecO == InitO /\[][NextO]_varsO /\Fair

(* 壊し方: 結果のコメントの印を取り違える（othp のコメントも結果のコメントにする） *)
ResultOthCounts(r) ==
  /\Alive
  /\(posted[r] \/othp[r])
  /\IF st[r] = RUN
    THEN /\(onTime[r] \/othp[r] \/LateResult)
         /\st' = [st EXCEPT ![r] = DONE]
         /\replyN' = [replyN EXCEPT ![r] = @ + 1]
    ELSE /\ReplyAgain(st[r])
         /\st' = st
         /\replyN' = [replyN EXCEPT ![r] = @ + 1]
  /\UNCHANGED <<live, posted, onTime, exp, why, dup, issueN, comN, busyAt, up, stops, runN, cutN, cutDue, cutKind, ev, cutIN, cutIDue, cutA, cutIA>>

(* ReplyOwnMark（request.md:77・:83・:86・F3-6・F3-13）: 結果をスレッドに返した依頼は、その依頼自身の印の付いた、実行が書いたコメントがあった。
   前の依頼の印のコメント・bot が自分で付けたコメントは、結果として返さない *)
ReplyOwnMark == \A m \in Msgs : (replyN[m] >= 1) => posted[m]

(* 到達の確かめ: その依頼の結果のコメントが付くより前に別の印のコメントが付き、それでも結果を返した（othp が立ったまま結果を返した） *)
NoOthDone == ~(\E m \in Msgs : othp[m] /\(st[m] = DONE))
(* 到達の確かめ: 別の印のコメントが付き、その依頼の結果のコメントがまだ無いまま対応中にいる（取り違えると返してしまう状態） *)
NoOthRun == ~(\E m \in Msgs : othp[m] /\(~posted[m]) /\(st[m] = RUN))
====

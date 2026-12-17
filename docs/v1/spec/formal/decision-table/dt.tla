---- MODULE dt ----
(* 共有の決定表 decision_table.csv の「発言が届いた」「課題にコメントが付いた」の行（1〜6・8〜10・12・13・18〜20・22〜30）を、入力の全部の組み合わせで総当たりする。
   入力（s = 0 Slack の発言 / 1 課題のコメント）:
     f = bot の形（0 PC・1 クラウド）, c = チャンネルが設定にある, a = 許可リストにある（s = 1 では GitHub のユーザーの許可リスト）,
     t = スレッドの中の発言, cp = 同じチャンネルに先に届いた終わりでない依頼がある（残った実行を含む）, ip = 同じ課題に同じ, ex = 実行の方法（0 cloud・1 local）,
     k = スレッドの種類:  N 課題の無いスレッド / B bot が新しい依頼で課題を立てたスレッド / R0 報告スレッド・未紐づけ / Rb 紐づけ済み・作業の前 /
                         Ra 紐づけ済み・作業の後 / X 報告スレッドの定義に当たるが課題は別のスレッドに紐づいている。
       s = 1 のときは、紐づけた課題の報告スレッドの状態で Rb か Ra だけ。
     ap = 指示文が承認の言葉だけ（R0・Rb・Ra のとき意味がある）, m = bot へのメンションが付いている（s = 0）,
     sl = コメントの最初の空でない行が /slackbot で始まる（s = 1）,
     b = bot が付けたコメントか、結果のコメントの印を含むコメント（s = 1。bot の gh のアカウントは許可リストの人と同じことが多いので、a = 1 のまま b = 1 がありうる。2 つの理由は 30 行目の同じ結果に入るので 1 つの入力にした）,
     e = 作業の後の承認の言葉だけの指示が、作業を始めた時刻より前に書かれた（Ra・ap = 1 のとき）。
   読み方のスイッチ（dt_lit は Lit = TRUE・Split22 = FALSE・Fix29 = FALSE・RowS = TRUE・Row25X = FALSE。dt_fix は Lit = FALSE・Split22 = TRUE・Fix29 = TRUE・RowS = TRUE・Row25X = TRUE）:
     Lit = TRUE 表の文字どおり（メンションの条件の無い行は、メンションの有無に依らない）。FALSE は 3〜6・8〜10・12・13・23 行目を bot へのメンションの付いた発言に狭く読む。
     Split22 = TRUE 22・28 行目から「承認の言葉だけ・作業を始めた時刻より前」を外す（RowS の行に任せる）。
     Fix29 = TRUE 29 行目の「実行の方法」の欄を local と読む（表の欄には文が入っている）。
     Row25X = TRUE 25 行目に「別のスレッドに紐づいた課題をリンクするスレッド（X）」を足す（F8 の入出力の順 7 は、メンションの無い返信なら何も書かない）。
     BotX = TRUE 26〜29・31 行目に「bot が付けたコメントでない」を足して読む（表の 26〜29・31 行目の文は bot が付けたコメントを除くと書いておらず、30 行目の「bot が付けたコメント（行頭が /slackbot でも）」と文字どおりでは重なる。FALSE は文字どおりの読み）。
     Row30B = TRUE 30 行目に bot が付けたコメント・結果のコメントの印を含むコメントを含める（FALSE は直す前の 30 行目）。
     Cp31 = TRUE 31 行目の「同じチャンネルに先に届いた依頼が無い」（cp = 0）を表のとおり持つ（FALSE は外した壊した版。動いている依頼があれば 20・29 行目が先で、「作業をもう始めた」は返さない）。
     RowS = TRUE F8 の本文（request.md の「作業をもう始めた」）から起こした行を足す（表には無い）。
   抜け = どの行にも当たらない入力、矛盾 = 結果の違う 2 行以上に当たる入力、重複 = 結果が同じ 2 行以上に当たる入力、使われない行 = どの入力にも当たらない行。
   課題のコメント（s = 1）の入力は、チャンネルが設定にあり、実行の方法が local のものだけを入れる（cloud のチャンネルの課題のコメントは読まない。request.md の F8「課題のコメントの指示」）。
   クラウドの形の発言は、メンションの付いたものだけを入れる（クラウドの形の manifest は発言の知らせを受けない。cli.md の D1）。
   出来事が別の行（7・11・14・15・16・17・21）はこの入力と重ならない（手で確かめる）。
   PrintT は 入力数・抜けの数・矛盾の数・重複の数・使われない行の集合 の順。 *)
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Drop, Loose9, Row24X, Lit, Split22, Fix29, RowS, Row25X, Row25M, BotX, Row30B, Cp31

VARIABLE v
Init == v = 0
Next == v' = v

Bits == 0..1
KindsOf(s, f, t) == IF s = 1 THEN {"Rb", "Ra"} ELSE IF t = 0 THEN {"-"} ELSE IF f = 0 THEN {"N", "B", "R0", "Rb", "Ra", "X", "M"} ELSE {"N", "B", "R0"}
RepK == {"R0", "Rb", "Ra"}
ApsOf(s, k, sl) == IF s = 1 THEN (IF sl = 1 THEN Bits ELSE {0}) ELSE IF k \in RepK THEN Bits ELSE {0}
EsOf(k, ap, sl, s) == IF (k = "Ra") /\ (ap = 1) /\ ((s = 0) \/ (sl = 1)) THEN Bits ELSE {0}
IOf(s, f, t, k) == IF s = 1 THEN 1 ELSE IF t = 0 THEN 0 ELSE IF k = "B" THEN 1 ELSE IF (k \in {"R0", "Rb", "Ra", "X"}) /\ (f = 0) THEN 1 ELSE 0
AllK == {"-", "N", "B", "R0", "Rb", "Ra", "X", "M"}
RawS(s) == {[s |-> s, f |-> f, c |-> c, a |-> a, t |-> t, i |-> IOf(s, f, t, k), cp |-> cp, ip |-> ip, ex |-> ex, k |-> k, ap |-> ap, m |-> m, sl |-> sl, b |-> b, e |-> e] :
  f \in (IF s = 1 THEN {0} ELSE Bits), c \in (IF s = 1 THEN {1} ELSE Bits), a \in Bits, t \in (IF s = 1 THEN {0} ELSE Bits), cp \in Bits, ip \in (IF s = 1 THEN {0} ELSE Bits), ex \in (IF s = 1 THEN {1} ELSE Bits), k \in AllK, ap \in Bits, m \in (IF s = 1 THEN {0} ELSE Bits), sl \in (IF s = 1 THEN Bits ELSE {0}), b \in (IF s = 1 THEN Bits ELSE {0}), e \in Bits}
Raw == UNION {RawS(s) : s \in Bits}
Valid(x) == /\ (x.k \in KindsOf(x.s, x.f, x.t))
            /\ (x.ap \in ApsOf(x.s, x.k, x.sl))
            /\ (x.e \in EsOf(x.k, x.ap, x.sl, x.s))
            /\ ((x.s = 1) => ((x.f = 0) /\ (x.t = 0) /\ (x.ip = 0) /\ (x.m = 0) /\ (x.c = 1) /\ (x.ex = 1)))
            /\ ((x.s = 0) => ((x.sl = 0) /\ (x.b = 0)))
            /\ ((x.f = 1) => (x.m = 1))
Inputs == {x \in Raw : Valid(x)}

Ok(x) == (x.c = 1) /\ (x.a = 1)
Rep(x) == (x.f = 0) /\ (x.k \in RepK)
Local(x) == (x.f = 0) /\ (x.ex = 1)
K24(x) == IF Row24X THEN x.k \in {"R0", "Rb", "Ra", "X"} ELSE x.k \in {"R0", "Rb", "Ra"}
Mn(x) == IF Lit THEN TRUE ELSE x.m = 1
Early(x) == (x.ap = 1) /\ (x.e = 1)
Sl0(x) == x.s = 0
Sl1(x) == x.s = 1
NotEarly(x) == IF Split22 THEN ~Early(x) ELSE TRUE
NoBot(x) == IF BotX THEN x.b = 0 ELSE TRUE

M(k, x) ==
  IF k = 1 THEN Sl0(x) /\ (x.c = 0)
  ELSE IF k = 2 THEN Sl0(x) /\ (x.c = 1) /\(x.a = 0)
  ELSE IF k = 3 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 0)
  ELSE IF k = 4 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 5 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "B")
  ELSE IF k = 6 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 1)
  ELSE IF k = 8 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 0)
  ELSE IF k = 9 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\((x.ip = 0) \/ Loose9)
  ELSE IF k = 10 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\(x.ip = 1)
  ELSE IF k = 12 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.t = 1) /\(x.i = 0) /\ ~Rep(x)
  ELSE IF k = 13 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k = "B")
  ELSE IF k = 18 THEN Sl0(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k \in {"R0", "Rb"}) /\(x.ap = 0)
  ELSE IF k = 19 THEN Sl0(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k \in {"R0", "Rb"}) /\(x.ap = 1)
  ELSE IF k = 20 THEN Sl0(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k \in RepK)
  ELSE IF k = 22 THEN Sl0(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "Ra") /\ NotEarly(x)
  ELSE IF k = 23 THEN Sl0(x) /\ Mn(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.k = "X")
  ELSE IF k = 24 THEN Sl0(x) /\ (x.m = 1) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.ex = 0) /\ K24(x)
  ELSE IF k = 25 THEN Sl0(x) /\ (x.m = 0) /\ Ok(x) /\(x.f = 0) /\ ((x.t = 0) \/ (x.k \in {"B", "N"}) \/ (Row25M /\ (x.k = "M")) \/ (x.ex = 0) \/ (Row25X /\ (x.k = "X")))
  ELSE IF k = 26 THEN Sl1(x) /\ Ok(x) /\(x.sl = 1) /\ NoBot(x) /\(x.ap = 0) /\(x.k = "Rb") /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 27 THEN Sl1(x) /\ Ok(x) /\(x.sl = 1) /\ NoBot(x) /\(x.ap = 1) /\(x.k = "Rb") /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 28 THEN Sl1(x) /\ Ok(x) /\(x.sl = 1) /\ NoBot(x) /\(x.k = "Ra") /\(x.cp = 0) /\(x.ex = 1) /\ NotEarly(x)
  ELSE IF k = 29 THEN Sl1(x) /\ Ok(x) /\(x.sl = 1) /\ NoBot(x) /\(x.cp = 1) /\ Fix29 /\(x.ex = 1)
  ELSE IF k = 30 THEN Sl1(x) /\(x.c = 1) /\(x.ex = 1) /\ ((x.a = 0) \/ (x.sl = 0) \/ (Row30B /\ (x.b = 1)))
  ELSE IF k = 31 THEN RowS /\ Ok(x) /\ Local(x) /\ ((~Cp31) \/ (x.cp = 0)) /\(x.k = "Ra") /\ Early(x) /\ ((x.s = 0) \/ ((x.sl = 1) /\ NoBot(x))) /\ ((x.s = 1) \/ ((x.t = 1) /\ (x.i = 1)))
  ELSE FALSE

Tag(k) == CASE k \in {1, 2, 25, 30} -> "IGN" [] k = 3 -> "NEWC" [] k = 4 -> "NEWL" [] k \in {5, 22, 28} -> "FOLLOW"
            [] k \in {6, 13, 20, 29} -> "DECL" [] k = 8 -> "NEWW" [] k = 9 -> "CFOLLOW" [] k = 10 -> "CDECL" [] k = 12 -> "NOTHREAD"
            [] k \in {18, 26} -> "PLAN" [] k \in {19, 27} -> "APPR" [] k = 23 -> "OTHER" [] k = 24 -> "CLOUDREP" [] k = 31 -> "STARTED"

AllRows == {1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13, 18, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31}
Rows == {k \in AllRows : k \notin Drop}
Hits(x) == {k \in Rows : M(k, x)}
Tags(x) == {Tag(k) : k \in Hits(x)}
Unc == {x \in Inputs : Hits(x) = {}}
Con == {x \in Inputs : Cardinality(Tags(x)) > 1}
Dup == {x \in Inputs : (Cardinality(Hits(x)) > 1) /\ (Cardinality(Tags(x)) = 1)}
Used == UNION {Hits(x) : x \in Inputs}
Unused == {k \in Rows : k \notin Used}

ASSUME PrintT(<<Cardinality(Inputs), Cardinality(Unc), Cardinality(Con), Cardinality(Dup), Unused>>)
NoGap == IF v = 0 THEN Unc = {} ELSE TRUE
NoContradiction == IF v = 0 THEN Con = {} ELSE TRUE
NoUnused == IF v = 0 THEN Unused = {} ELSE TRUE
====

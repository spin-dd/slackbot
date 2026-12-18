---- MODULE dt ----
(* 共有の決定表 decision_table.csv の「発言が届いた」の行（1〜6・8〜10・12・13・18〜20・22〜25）を、入力の全部の組み合わせで総当たりする。
   出来事が別の行（7・11・14・15・16・17・21）はこの入力と重ならない（手で確かめる）。26〜31 行目は Q-S-083 で外れた。
   入力（Slack の発言だけ）:
     f = bot の形（0 PC・1 クラウド）, c = チャンネルが設定にある, a = 許可リストにある,
     t = スレッドの中の発言, cp = 同じチャンネルに先に届いた終わりでない依頼がある（残った実行を含む）, ip = 同じ課題に同じ, ex = 実行の方法（0 cloud・1 local）,
     k = スレッドの種類:  N 課題の無いスレッド（親投稿に課題のリンクがちょうど 1 つでない・親投稿を読めない）/ B bot が新しい依頼で課題を立てたスレッド /
                         R0 報告スレッド・未紐づけ / Rb 紐づけ済み・作業の前 / Ra 紐づけ済み・作業の後 /
                         X 報告スレッドの定義に当たるが課題は別のスレッドに紐づいている /
                         M 紐づけた課題のリポジトリがチャンネルの今の設定と違う（request.md の F8 の順 5。課題が無いとみなす。12 行目の見出し・Q-D-051）,
     ap = 指示文が承認の言葉だけ（R0・Rb・Ra のとき意味がある）, m = bot へのメンションが付いている。
   i（スレッドに対応する課題がある）は t・k・f から決まる派生の列。M は課題が無いとみなす（i = 0。MHasIssue = TRUE は壊した版）。
   クラウドの形の発言は、メンションの付いたものだけを入れる（クラウドの形の manifest は発言の知らせを受けない。cli.md の D1・cloud.md）。
   読み方のスイッチ（dt_fix は Lit = FALSE・Row24X = TRUE・Row25X = TRUE・Row25M = TRUE・Row19Before = FALSE・Row22Ap = FALSE・MHasIssue = FALSE・Loose9 = FALSE）:
     Lit = TRUE 表の文字どおり（メンションの条件の無い行は、メンションの有無に依らない）。FALSE は 3〜6・8〜10・12・13・23 行目を bot へのメンションの付いた発言に狭く読む（各行の見出しの括弧書き）。
     Row24X = TRUE 24 行目の報告スレッドに X（別のスレッドに紐づいた課題をリンクするスレッド）を含める。
     Row25X = TRUE 25 行目に X を足す（メンションの無い返信は何も書かない）。 Row25M = TRUE 25 行目に M を足す。
     Row19Before = TRUE 19 行目（承認の言葉だけ）を作業の前だけに当てる壊した版（Q-S-089 より前の分け方。作業の後の承認の言葉だけが 22 行目にも当たらず抜ける）。FALSE は作業の前でも後でも当てる（Q-S-089）。
     Row22Ap = TRUE 22 行目（作業の後の続きの依頼）を承認の言葉だけにも当てる壊した版（Q-S-089 より前の分け方。19 行目と割れる）。FALSE は承認の言葉だけでない発言だけに当てる。
     MHasIssue = TRUE M を課題のあるスレッドと読む壊した版（12 行目の「課題が無いとみなす」を読まない）。
     Loose9 = TRUE 9 行目の「同じ課題に先に届いた依頼がない」を外す壊した版。
   抜け = どの行にも当たらない入力、矛盾 = 結果の違う 2 行以上に当たる入力、重複 = 結果が同じ 2 行以上に当たる入力、使われない行 = どの入力にも当たらない行。
   PrintT は 入力数・抜けの数・矛盾の数・重複の数・使われない行の集合 の順。 *)
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Drop, Loose9, Row24X, Lit, Row25X, Row25M, Row19Before, Row22Ap, MHasIssue

VARIABLE v
Init == v = 0
Next == v' = v

Bits == 0..1
KindsOf(f, t) == IF t = 0 THEN {"-"} ELSE IF f = 0 THEN {"N", "B", "R0", "Rb", "Ra", "X", "M"} ELSE {"N", "B", "R0"}
RepK == {"R0", "Rb", "Ra"}
ApsOf(k) == IF k \in RepK THEN Bits ELSE {0}
IOf(f, t, k) == IF t = 0 THEN 0 ELSE IF k = "B" THEN 1 ELSE IF (k \in {"R0", "Rb", "Ra", "X"}) /\ (f = 0) THEN 1 ELSE IF (k = "M") /\ MHasIssue /\ (f = 0) THEN 1 ELSE 0
AllK == {"-", "N", "B", "R0", "Rb", "Ra", "X", "M"}
Raw == {[f |-> f, c |-> c, a |-> a, t |-> t, i |-> IOf(f, t, k), cp |-> cp, ip |-> ip, ex |-> ex, k |-> k, ap |-> ap, m |-> m] :
  f \in Bits, c \in Bits, a \in Bits, t \in Bits, cp \in Bits, ip \in Bits, ex \in Bits, k \in AllK, ap \in Bits, m \in Bits}
Valid(x) == /\ (x.k \in KindsOf(x.f, x.t))
            /\ (x.ap \in ApsOf(x.k))
            /\ ((x.f = 1) => (x.m = 1))
Inputs == {x \in Raw : Valid(x)}

Ok(x) == (x.c = 1) /\ (x.a = 1)
Rep(x) == (x.f = 0) /\ (x.k \in RepK)
Local(x) == (x.f = 0) /\ (x.ex = 1)
K24(x) == IF Row24X THEN x.k \in {"R0", "Rb", "Ra", "X"} ELSE x.k \in {"R0", "Rb", "Ra"}
K19(x) == (x.k = "R0") \/ (x.k = "Rb") \/ ((~Row19Before) /\ (x.k = "Ra"))
Mn(x) == IF Lit THEN TRUE ELSE x.m = 1

M(k, x) ==
  IF k = 1 THEN x.c = 0
  ELSE IF k = 2 THEN (x.c = 1) /\(x.a = 0)
  ELSE IF k = 3 THEN Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 0)
  ELSE IF k = 4 THEN Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 5 THEN Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "B")
  ELSE IF k = 6 THEN Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 1)
  ELSE IF k = 8 THEN Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 0)
  ELSE IF k = 9 THEN Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\((x.ip = 0) \/ Loose9)
  ELSE IF k = 10 THEN Mn(x) /\ Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\(x.ip = 1)
  ELSE IF k = 12 THEN Mn(x) /\ Ok(x) /\(x.t = 1) /\(x.i = 0) /\ ~Rep(x)
  ELSE IF k = 13 THEN Mn(x) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k = "B")
  ELSE IF k = 18 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k \in {"R0", "Rb"}) /\(x.ap = 0)
  ELSE IF k = 19 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\ K19(x) /\(x.ap = 1)
  ELSE IF k = 20 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k \in RepK)
  ELSE IF k = 22 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "Ra") /\ ((x.ap = 0) \/ Row22Ap)
  ELSE IF k = 23 THEN Mn(x) /\ Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.k = "X")
  ELSE IF k = 24 THEN (x.m = 1) /\ Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.ex = 0) /\ K24(x)
  ELSE IF k = 25 THEN (x.m = 0) /\ Ok(x) /\(x.f = 0) /\ ((x.t = 0) \/ (x.k \in {"B", "N"}) \/ (Row25M /\ (x.k = "M")) \/ (x.ex = 0) \/ (Row25X /\ (x.k = "X")))
  ELSE FALSE

Tag(k) == CASE k \in {1, 2, 25} -> "IGN" [] k = 3 -> "NEWC" [] k = 4 -> "NEWL" [] k \in {5, 22} -> "FOLLOW"
            [] k \in {6, 13, 20} -> "DECL" [] k = 8 -> "NEWW" [] k = 9 -> "CFOLLOW" [] k = 10 -> "CDECL" [] k = 12 -> "NOTHREAD"
            [] k = 18 -> "PLAN" [] k = 19 -> "APPR" [] k = 23 -> "OTHER" [] k = 24 -> "CLOUDREP"

AllRows == {1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13, 18, 19, 20, 22, 23, 24, 25}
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

---- MODULE dt ----
(* 共有の決定表 decision_table.csv の「発言が届いた」の行（1〜6・8〜10・12・13・18・19・20・22・23・24）を入力の全部の組み合わせで総当たりする。
   入力: f = bot の形（0 PC・1 クラウド）, c = チャンネルが設定にある, a = 許可リストにある, t = スレッドの中の発言,
   cp = 同じチャンネルに先に届いた終わりでない依頼がある（残った実行を含む）, ip = 同じ課題に同じ, ex = 実行の方法（0 cloud・1 local）,
   k = スレッドの種類（t = 0 なら "-"）:
     "N" 課題の無いスレッド（依頼の記録が無く、親投稿の課題へのリンクが 1 つでない）
     "B" bot が新しい依頼で課題を立てたスレッド（依頼の記録のある）
     "R0" 報告スレッドで、課題がまだどのスレッドにも紐づいていない（最初の指示）
     "Rb" 報告スレッドで、紐づけ済み・作業の前
     "Ra" 報告スレッドで、紐づけ済み・作業の後
     "X" 報告スレッドの定義（親投稿が課題へのリンクをちょうど 1 つ持つ）に当たるが、その課題は別のスレッドに紐づいている
   ap = 指示文に「この計画で進めて」を含む（k が R0・Rb のときだけ意味がある）,
   i = スレッドに対応する課題がある（k から決まる。PC の形では B・R0・Rb・Ra・X が 1、クラウドの形では B だけが 1。
       クラウドの形は親投稿を読まず、報告スレッドを知らない）。
   クラウドの形のスレッドの種類は N・B・R0 だけを置く（R0 は用語集の報告スレッドの定義に当たるが、クラウドの形には紐づけも作業の前後も無い）。
   表の文字どおりの読み: 5・13 行目の出来事は「bot が新しい依頼で課題を立てたスレッド」なので k = "B" の入力に当たる。
   12 行目の出来事は「PC の形の報告スレッドを除く」なので、PC の形の R0・Rb・Ra を除く。
   24 行目の出来事は「報告スレッド」で、用語集の定義（親投稿がリンクをちょうど 1 つ持つ）に当たる R0・Rb・Ra・X を含む（Row24X = TRUE）。
   Row24X = FALSE は、24 行目を R0・Rb・Ra だけに狭く読む壊した版（陽性対照）。
   抜け = どの行にも当たらない入力、重なり = 2 行以上に当たる入力、使われない行 = どの入力にも当たらない行。
   出来事が別の行（7・11・14・15・16・17・21）はこの入力と重ならない（手で確かめる）。
   PrintT は 入力数・抜けの数・重なりの数・使われない行の集合 の順。 *)
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Drop, Loose9, Row24X

VARIABLE v
Init == v = 0
Next == v' = v

Bits == 0..1
KindsOf(f, t) == IF t = 0 THEN {"-"} ELSE IF f = 0 THEN {"N", "B", "R0", "Rb", "Ra", "X"} ELSE {"N", "B", "R0"}
ApsOf(k) == IF k \in {"R0", "Rb"} THEN Bits ELSE {0}
IOf(f, t, k) == IF t = 0 THEN 0 ELSE IF k = "B" THEN 1 ELSE IF (k \in {"R0", "Rb", "Ra", "X"}) /\ (f = 0) THEN 1 ELSE 0
AllK == {"-", "N", "B", "R0", "Rb", "Ra", "X"}
Raw == {[f |-> f, c |-> c, a |-> a, t |-> t, i |-> IOf(f, t, k), cp |-> cp, ip |-> ip, ex |-> ex, k |-> k, ap |-> ap] :
  f \in Bits, c \in Bits, a \in Bits, t \in Bits, cp \in Bits, ip \in Bits, ex \in Bits, k \in AllK, ap \in Bits}
Inputs == {x \in Raw : (x.k \in KindsOf(x.f, x.t)) /\ (x.ap \in ApsOf(x.k))}

Ok(x) == (x.c = 1) /\(x.a = 1)
Rep(x) == (x.f = 0) /\ (x.k \in {"R0", "Rb", "Ra"})
Local(x) == (x.f = 0) /\(x.ex = 1)
K24(x) == IF Row24X THEN x.k \in {"R0", "Rb", "Ra", "X"} ELSE x.k \in {"R0", "Rb", "Ra"}

M(k, x) ==
  IF k = 1 THEN (x.c = 0)
  ELSE IF k = 2 THEN (x.c = 1) /\(x.a = 0)
  ELSE IF k = 3 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 0)
  ELSE IF k = 4 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 5 THEN Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "B")
  ELSE IF k = 6 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 1)
  ELSE IF k = 8 THEN Ok(x) /\(x.f = 1) /\(x.t = 0)
  ELSE IF k = 9 THEN Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\((x.ip = 0) \/ Loose9)
  ELSE IF k = 10 THEN Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\(x.ip = 1)
  ELSE IF k = 12 THEN Ok(x) /\(x.t = 1) /\(x.i = 0) /\ ~Rep(x)
  ELSE IF k = 13 THEN Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k = "B")
  ELSE IF k = 18 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k \in {"R0", "Rb"}) /\(x.ap = 0)
  ELSE IF k = 19 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k \in {"R0", "Rb"}) /\(x.ap = 1)
  ELSE IF k = 20 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1) /\(x.k \in {"R0", "Rb", "Ra"})
  ELSE IF k = 22 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0) /\(x.k = "Ra")
  ELSE IF k = 23 THEN Ok(x) /\ Local(x) /\(x.t = 1) /\(x.i = 1) /\(x.k = "X")
  ELSE IF k = 24 THEN Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.ex = 0) /\ K24(x)
  ELSE FALSE

Rows == {k \in {1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13, 18, 19, 20, 22, 23, 24} : k \notin Drop}
Hits(x) == {k \in Rows : M(k, x)}
Unc == {x \in Inputs : Hits(x) = {}}
Ovl == {x \in Inputs : Cardinality(Hits(x)) > 1}
Used == UNION {Hits(x) : x \in Inputs}
Unused == {k \in Rows : k \notin Used}

ASSUME PrintT(<<Cardinality(Inputs), Cardinality(Unc), Cardinality(Ovl), Unused>>)
NoGap == IF v = 0 THEN Unc = {} ELSE TRUE
NoOverlap == IF v = 0 THEN Ovl = {} ELSE TRUE
NoUnused == IF v = 0 THEN Unused = {} ELSE TRUE
====

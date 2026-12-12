"""spec-loop の表示用ページを作る MkDocs のフック（spec-loop の雛形。init-mkdocs.py が写した）。

ページに印 `<!-- spec-loop: <名前> -->` を書くと、`on_page_markdown` がその場所を描画関数の出力に置き換える。
**正本は CSV のまま**——ページに表を書き写さない。標準ライブラリだけで動く（正本リポジトリへ写されて単独で動く）。

| 印 | 描くもの |
| --- | --- |
| `qa` | 各版の `docs/v<n>/shared/qa.csv` を、版ごとの節に（件数・一覧・質問ごとの詳細。推奨の選択肢と理由も） |
| `decision_table` | 各版の `docs/v<n>/shared/decision_table.csv` を、版ごとの節に（見出しの行どおりの表。#369） |
| `infra` | 各版の `docs/v<n>/shared/infra.csv`（基盤要件）を、版ごとの節に（決定表と同じく見出しの行どおりの表。#950） |
| `glossary` | 各版の `docs/v<n>/shared/glossary.csv`（用語集）を、版ごとの節に（決定表と同じく見出しの行どおりの表。#1164） |
| `mocks` | 各版の `docs/v<n>/requirements/mocks/` の UI モックへのリンクを、版ごとの節に（HTML の `<画面名>.html` と React の `<画面名>/index.html`。#952） |
| `review` | レビューの目次（#1795）——レビュー成果物の並び（`REVIEW_ITEMS`）の目次と、項目ごとの節に、各版の表（見出しの行どおり）・図と文書へのリンク・表示用のページへのリンク。置いていないものは「表が無い（未検討）」など |

**描くのは共有の層の表だけ**——内部の層の表（`docs/v<n>/spec/qa-dev.csv`）は描かない（開発者が決めて記録するもの。
spec-loop の `references/qa-csv.md` の「層」）。

- **版は重ね合わせない。** v2 で同じ `No` の行を置いて問い直した質問は、v1 と v2 の両方の節に出る。
  アンカーは `v<n>-q-001` の形で、版をまたいで一意。
- **読めない表・見出しが列名と違う表・知らない印は、警告を出し、ページにも注意書きを置く。**
  警告は `mkdocs` のロガーに出すので、`mkdocs build --strict` は落ちる（黙って空の表を出さない）。
- **列の決まりの検査はしない**——それは spec-loop の `check-qa-csv.py` の仕事。ここが見るのは見出しの行だけ。
  **推奨の列が無い見出しは前の形（spec-loop 0.17.0 まで）の表**で、警告に移す手順の指し先を添える。
  逆に、前の形のフック（推奨の列を知らない）は新しい表を「見出しが違う」で警告する——どちらでも黙って崩れた表は出ない。
  **フックを新しくする手順は spec-loop の `references/tree.md` の「Q&A 表を移す」**。
- セルの文字は HTML と Markdown の記号をエスケープし、改行は `<br>` にする（表を壊さない）。
  **CSV の文字は表のセルにだけ置く**——段落や箇条書きに置くと、行頭の `!!! `・字下げ・`1. ` がブロックの記法に読まれる。
- **版の中の表は、書いた綴りのとおりに探す**（`lookup`。#514）——`root / "shared" / "qa.csv"` を開くと、大文字小文字を区別しない
  ファイルシステム（macOS の既定）でだけ `docs/v2/Shared/qa.csv` を開いてしまい、重ね合わせ（spec-loop の `merge-versions.py`）が
  断る綴りをここだけが描く。**綴りだけ違う名前（大文字小文字・Unicode の正規化）で表に届くなら、警告して読まない**——区別する
  ファイルシステム（GitHub Pages の Linux）では前は黙って描かなかったので、どちらでも同じ警告にした。直し方は spec-loop の
  `references/versions.md` の「綴りの誤りの移行」。**区別するファイルシステムで綴りどおりの表も並ぶなら、そちらは描く。**
  **git は使わない**（単独で動く）ので、コミットの綴りは正しいのに手元のフォルダだけ古い綴り（`Shared/`）が残る形でも警告する
  ——重ね合わせは index の綴りで読んで通すが、ここはディスクの綴りで読む（ディスク上で改名すれば消える）。
  見るのは版の中で表に届く綴りだけ——綴りの決まり全体（`removed.csv`・ほかのファイル）は重ね合わせの検査の仕事。
  **一覧を読めないフォルダ（実行の権限だけ）を通って表に届くなら、綴りを確かめられないので警告して描かない**（綴りどおりでも。CLI の検査と同じく止める側）。
- 描くものを足すときは、描画関数を書いて `RENDERERS` に足す（リンクをページからの相対で書く描画関数は `PAGE_RENDERERS`）。
- **UI モック（`mocks`）はリンクを描くだけ**——モックのファイル（`.html`・`.jsx`）は MkDocs が `docs/` の中のほかのファイルと同じくそのまま写す。
  リンクは印を書いたページからの相対で書き、MkDocs がサイトの URL に直す（`use_directory_urls` に従う）。**`.` で始まる名前は読まない**
  （重ね合わせが読まないので）。**入口の `index.html` の無いディレクトリ・`.html` でないファイル・綴りだけ違う `requirements/`・`mocks/`・一覧を読めない
  フォルダは、警告してリンクにしない**（黙って落とさない）。決まり（形式・置き場所）は spec-loop の `references/tree.md` の「UI モック」。
- **レビューの目次（`review`）の並びと出どころは、spec-loop の `references/tree.md` の「ドキュメントのツール」の「レビューの目次」が原本**（`REVIEW_ITEMS` はその写し）。
  **置いていない出どころは黙って空にせず、種類ごとの文（`REVIEW_KINDS`。表なら「表が無い（未検討）」）を書く**。表示用のページ（`glossary.md` など）を持つ表は、
  ページがサイトに在ればリンクにし、無ければ表をそのまま描く。「前の版からの変更」は v2 以降の版に置いたもの（差分だけを置く決まり）と `removed.csv`——重ね合わせは読み込まない。
- **決定表（`decision_table`）は列を決めない**——見出しの行をそのまま表の見出しにする（列の決まりは正本リポジトリが持つ）。
  **最初の行が見出し**で、空・空白だけなら警告する（次の行を見出しに繰り上げない）。見出しより長い行があれば、
  見出しの右を空で埋めて**全部の列を描く**（黙って切らない。`build-proposal.py` の仕様書と同じ）。版は重ね合わせない（Q&A 表と同じ）。

**ほかのプラグインのフックを登録する口**（#1098）——このファイルの隣の `spec_loop_plugins/` に置いた Python のファイル（`.`・`_` で始まる名前は除く）を
名前の順に読み込み、MkDocs のイベント（`EVENTS`）を、spec-loop の処理の後に順に渡す。**`mkdocs.yml` を書き換えずにフックを足すため**で、登録は
spec-loop の `init-mkdocs.py --hook <ファイル>` が写す。決まり（置き場所・渡すイベント・UI モックの行）は spec-loop の `references/tree.md` の「ドキュメントのツール」。

- 返した値は次のフックに渡す（`None` なら受けた値のまま）——MkDocs のフックと同じ形。
- **読み込めないファイル**（構文の誤り・例外）は警告して飛ばす（`--strict` で落ちる）。イベントの中の例外は止めずに MkDocs に上げる（ビルドが落ちる）。
- **UI モック**: 登録したフックが `spec_loop_mocks(docs_dir)` を持てば、`mocks` の印がその行を版ごとの節に足す。行は辞書で、`version`（版の番号）と、
  `name`（名前）・`path`（サイトの中の場所——フックが `on_files` で足したファイルの `src_uri`）・`kind`（形式）か、`problem`（作れなかった理由。警告と注意書きにする）。
- **登録が無ければ（ディレクトリが無い・空）、今までと同じに描く。**

**本文の Q&A の番号（`Q-008`）は、Q&A 表のページ（`qa.md`）のアンカーへのリンクにする**（正本は番号のまま。
決まりは spec-loop の `references/qa-csv.md` の「本文での番号」）。`on_page_content` が**描いた後の HTML** に掛けるので、
描画関数が描いた表のセルにも掛かる。

- **書き換えるのは HTML の文字だけ**（タグ・属性・コメントは変えない）。次の要素の中は変えない:
  見出し（`h1`〜`h6`）・コード（`pre`・`code`・`kbd`・`samp`）・リンク（`a`）・`script`・`style`・`textarea`・`title`。
  **Markdown を読み直さない**——見出しかコードかリンクかは、MkDocs（Python-Markdown と拡張）が描いた結果で決まる
  （アドモニション・箇条書き・引用の中も、字下げのコードブロックも、生の HTML も同じ扱いになる）。
- リンク先は MkDocs の `File.url_relative_to` で作る（`use_directory_urls` に従う）。
- 版は、`docs/v<n>/` の下のページなら `v1`〜`v<n>` のうち、版の外のページならすべての版のうち、
  **その番号を持つ最も新しい版**（版は重ね合わせないので、問い直していない番号は前の版の節にしか無い）。
- **リンクにする版の Q&A 表に無い番号はリンクにせず警告する**（打ち間違いを拾う）。版の下のページなら、
  その版より新しい版にだけある番号もここに入る。読めない表の番号は数えない（表の警告は Q&A 表のページで出る）。
- Q&A 表のページ（`qa` の印を持つページ）と、`qa.md` の無いサイトは変えない。
- **素の本文に書いた URL（`https://ex.com/Q-001`・`…?id=Q-001`・`…#Q-001`）の中の番号は変えない**（#341）——
  `<a>` の中は上の決まりで変えないが、素の URL は MkDocs が `<a>` にしないので、文字の中から URL を先に除く。
  URL は `<英字のスキーム>://` か `www.` で始まり、空白・`<`・`>`・引用符（描いた HTML の `&lt;`・`&gt;`・`&quot;`・`&#x27;` も）・
  全角の句読点・かぎ括弧（`。、，．：；！？「」『』【】〈〉《》`）の手前までとみなす（文の区切りの後ろの番号をリンクにするため）。
  **全角の丸括弧は対で数える**——URL の中で開いた `（` に対応する `）` は URL の中、対の無い `）` で終える
  （`https://ja.wikipedia.org/wiki/仕様（改訂）/Q-001` を割らず、`（https://ex.com/a）。Q-001` の番号はリンクにする）。
  半角の記号（`.`・`)` など）は URL の中にも現れるので区切りにしない——`https://ex.com/a.Q-001` の番号はリンクにならない。
"""

from __future__ import annotations

import csv
import html
import importlib.util
import logging
import os
import posixpath
import re
import stat
import unicodedata
from pathlib import Path
from urllib.parse import quote

log = logging.getLogger("mkdocs.hooks.spec_loop_pages")

MARKER = re.compile(r"<!--\s*spec-loop:\s*(?P<name>[A-Za-z0-9_-]+)\s*-->")
VERSION = re.compile(r"v[1-9][0-9]*")

# spec-loop の references/qa-csv.md の列（check-qa-csv.py の COLUMNS と同じ。写しなので、テストが突き合わせる）
QA_COLUMNS = ["No", "起票元", "質問", "選択肢", "推奨", "推奨の理由", "回答", "反映先", "状態", "費用への影響"]
QA_DONE = "反映済み"
QA_PROVISIONAL = "暫定反映"
QA_NO_ANSWER = "未回答"
QA_NO_RECOMMENDATION = "なし"
QA_MIGRATION = "spec-loop の references/tree.md の「Q&A 表を移す」"
QA_OPTION_SEPARATOR = " / "

QA_PAGE = "qa.md"
SHARED = "shared"
QA_TABLE = "qa.csv"
DECISION_TABLE = "decision_table.csv"
INFRA_TABLE = "infra.csv"
GLOSSARY_TABLE = "glossary.csv"
REQUIREMENTS = "requirements"
MOCKS = "mocks"
MOCK_HTML = ".html"
MOCK_ENTRY = "index.html"
SPELLING_MIGRATION = "spec-loop の references/versions.md の「綴りの誤りの移行」"
# ほかのプラグインのフックを登録する口（#1098）。このファイルの隣のディレクトリ。名前は init-mkdocs.py の写し（テストが突き合わせる）
PLUGINS_DIR = "spec_loop_plugins"
# 登録したフックに渡す MkDocs のイベント（受けるもの → 渡すときのキーワード）。最初の引数を受けるイベントは、返した値を次に渡す
EVENTS = {
    "on_config": ("config", ()),
    "on_pre_build": (None, ("config",)),
    "on_files": ("files", ("config",)),
    "on_nav": ("nav", ("config", "files")),
    "on_page_markdown": ("markdown", ("page", "config", "files")),
    "on_page_content": ("html", ("page", "config", "files")),
    "on_post_page": ("output", ("page", "config")),
    "on_post_build": (None, ("config",)),
}
MOCKS_PORT = "spec_loop_mocks"
# 素の本文の URL（#341）。番号のリンク化はこの中を変えない
URL = re.compile(r"(?:[A-Za-z]+://|www\.)\S+?(?=[\s<>\"']|&(?:lt|gt|quot|#39|#x27);|$)")
# URL を終える全角の文字（丸括弧は対で数えるので url_end が見る）
URL_STOP = set("。、，．：；！？「」『』【】〈〉《》")


def url_end(candidate: str) -> int:
    """URL の候補のうち、URL とみなす長さ。全角の句読点・かぎ括弧と、対の無い全角の閉じ丸括弧の手前で終える。"""
    depth = 0
    for index, char in enumerate(candidate):
        if char in URL_STOP:
            return index
        if char == "（":
            depth += 1
        elif char == "）":
            if depth == 0:
                return index
            depth -= 1
    return len(candidate)
# 起票元ごとの番号の印（`Q-S-001`。#278）。印の無い前の形の番号（`Q-001`）もリンクにする
QA_MARKS = "RSFD"
QA_NUMBER = re.compile(rf"(?<![A-Za-z0-9_-])Q-(?:[{QA_MARKS}]-)?[0-9]{{3,}}(?![A-Za-z0-9_-])")
# HTML の、文字でないもの: コメント・CDATA・宣言と処理命令・タグ（属性の値の中の > で切らない）。group(1) は終わりの /、group(2) は要素名
MARKUP = re.compile(r"<!--.*?-->|<!\[CDATA\[.*?\]\]>|<[!?][^>]*>"
                    r"|<(/?)([A-Za-z][A-Za-z0-9-]*)(?:\"[^\"]*\"|'[^']*'|[^'\">])*>", re.DOTALL)
# 中の文字を変えない要素
UNLINKED = {"a", "code", "pre", "kbd", "samp", "script", "style", "textarea", "title", "h1", "h2", "h3", "h4", "h5", "h6"}
# Q&A 表のページ（on_page_markdown が印を見て記録し、on_page_content が飛ばす）
qa_pages: set[str] = set()
MARKDOWN_SPECIAL = re.compile(r"([\\`*_\[\]{}#|])")
ANCHOR_UNSAFE = re.compile(r"[^a-z0-9_-]+")


def text(value: str) -> str:
    """セル・本文に置く文字。HTML と Markdown の記号をエスケープし、改行を <br> にする。"""
    escaped = html.escape(value.replace("\r\n", "\n").replace("\r", "\n"), quote=False)
    return MARKDOWN_SPECIAL.sub(r"\\\1", escaped).replace("\n", "<br>")


def anchor(version: int, number: str) -> str:
    """見出しの `{#…}` とリンクの `(#…)` に置く名前。使えない文字は `-` にする（空白・`}` で属性が割れないように）。"""
    return f"v{version}-" + ANCHOR_UNSAFE.sub("-", number.lower())


def fold(name: str) -> str:
    """大文字小文字・Unicode の正規化を畳む——spec-loop の `merge-versions.py` の `fold` の写し（フックは単独で動くので読み込まない。
    写しがずれていないかは、spec-loop のリポジトリの `scripts/test-init-mkdocs.py` が試料で突き合わせる）。"""
    return unicodedata.normalize("NFC", name).casefold()


def lookup(root: Path, *parts: str) -> tuple[Path | None, list[Path], list[Path]]:
    """`root` の下の `parts` を書いた綴りで探す（#514）。
    (綴りどおりに在るファイル（無ければ None）, 綴りだけ違う名前で届くファイル, 綴りを確かめられないフォルダ)。

    パスを組み立てて開かない——区別しないファイルシステムでは `root / "shared" / "qa.csv"` が `Shared/qa.csv` を開く。
    各段の名前を一覧（`os.listdir`）から、`fold` で同じになるものを全部たどる。**一覧を読めないフォルダ（実行の権限だけ）を
    通して書いた綴りのパスで表に届くなら、綴りを確かめられないので読まずに返す**（CLI の `check-qa-csv.py` の `misspelled` と
    同じく止める側。黙って描かないと、区別する FS でも綴りどおりの表が消える）。
    """
    found = [(root, True, ())]
    unverified = []
    for index, part in enumerate(parts):
        step = []
        for directory, spelled, _ in found:
            try:
                entries = sorted(os.listdir(directory))
            except OSError:
                if spelled and maybe_file(directory.joinpath(*parts[index:])):
                    unverified.append(directory)
                continue
            step += [(directory / entry, spelled and entry == part, ()) for entry in entries if fold(entry) == fold(part)]
        found = step
    files = [(path, spelled) for path, spelled, _ in found if path.is_file()]
    return (next((path for path, spelled in files if spelled), None), [path for path, spelled in files if not spelled],
            unverified)


def maybe_file(path: Path, kind=stat.S_ISREG) -> bool:
    """書いた綴りのパスで表に届くかもしれないか。届く・確かめられない（権限の無いフォルダの下。EACCES）なら True、無いなら False。
    `kind` は `stat.S_ISREG`（表のファイル）か `stat.S_ISDIR`（`lookup_dir` のディレクトリ）。

    `Path.is_file` は使わない——Python 3.12 は権限の無いフォルダの下で `PermissionError` を投げ（`mkdocs build` が落ちる）、
    3.14 は False を返す（黙って飛ばす）ので、版で答えが違う（#514 の狭いパスの F1）。どちらの版でも確かめられないものは警告する。
    """
    try:
        return kind(os.stat(path).st_mode)
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError:
        return True


def lookup_dir(root: Path, *parts: str) -> tuple[Path | None, list[Path], list[Path]]:
    """`root` の下の `parts` のディレクトリを書いた綴りで探す（`lookup` のディレクトリ版。#952）。
    (綴りどおりに在るディレクトリ（無ければ None）, 綴りだけ違う名前で届くディレクトリ, 綴りを確かめられないフォルダ)。"""
    found = [(root, True)]
    unverified = []
    for index, part in enumerate(parts):
        step = []
        for directory, spelled in found:
            try:
                entries = sorted(os.listdir(directory))
            except OSError:
                if spelled and maybe_file(directory.joinpath(*parts[index:]), stat.S_ISDIR):
                    unverified.append(directory)
                continue
            step += [(directory / entry, spelled and entry == part) for entry in entries
                     if fold(entry) == fold(part) and (directory / entry).is_dir()]
        found = step
    return (next((path for path, spelled in found if spelled), None), [path for path, spelled in found if not spelled],
            unverified)


def misspelled_problems(docs_dir: Path, wrong: list[Path], want: str, unverified: list[Path] = ()) -> list[str]:
    """綴りだけ違う名前で届いた表と、綴りを確かめられないフォルダの警告（ページの注意書き）。"""
    return [problem(f"{path.relative_to(docs_dir)}: 一覧を読めないので、{want} の綴りを確かめられず読まない"
                    f"（区別しないファイルシステムでは綴りだけ違う名前を開けてしまう。一覧を読めるように権限を直す）")
            for path in unverified] + [problem(f"{path.relative_to(docs_dir)}: {want} と大文字小文字・Unicode の正規化だけ違う名前なので読まない"
                    f"（区別しないファイルシステムでだけ {want} として開けてしまう。直し方は {SPELLING_MIGRATION}）")
            for path in wrong]


def versions(docs_dir: Path) -> list[tuple[int, Path]]:
    found = []
    for entry in docs_dir.iterdir():
        if VERSION.fullmatch(entry.name) and entry.is_dir():
            found.append((int(entry.name[1:]), entry))
    return sorted(found)


def problem(message: str) -> str:
    log.warning("spec-loop: %s", message)
    return f'!!! warning "表示できない"\n\n    {text(message)}\n'


def read_qa(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        header = next(reader, None)
        if header != QA_COLUMNS:
            hint = f"。推奨の列が無い——前の形の表なら、移す手順は {QA_MIGRATION}" if header and "推奨" not in header else ""
            raise ValueError(f"見出しの行が列名（{','.join(QA_COLUMNS)}）と違う: {header}{hint}")
        # 空白だけの行は空行として読み飛ばす（check-qa-csv.py と同じ）
        return [dict(zip(QA_COLUMNS, row + [""] * (len(QA_COLUMNS) - len(row))))
                for row in reader if any(cell.strip() for cell in row)]


def qa_is_provisional(row: dict[str, str]) -> bool:
    """暫定の行か——check-qa-csv.py の is_provisional の写し（状態だけで決め、回答の文言は見ない。テストが試料で突き合わせる）。"""
    return row["状態"].strip() == QA_PROVISIONAL


def qa_section(version: int, rows: list[dict[str, str]]) -> list[str]:
    # 状態は前後の空白を落として比べる——qa_is_provisional と揃える（片方だけ落とすと 3 つの件数が食い違う）
    done = sum(row["状態"].strip() == QA_DONE for row in rows)
    # 暫定の回答で反映した行は、反映済みでも確認中でもない（仕様には反映済み・利用者の確認待ち）
    provisional = sum(qa_is_provisional(row) for row in rows)
    pending = len(rows) - done - provisional
    answered = sum(row["状態"].strip() != QA_DONE and not qa_is_provisional(row) and row["回答"].strip() not in ("", QA_NO_ANSWER)
                   for row in rows)
    out = [f"## v{version}", "",
           f"確認中 {pending} 件（うち回答あり・未反映 {answered} 件）・暫定反映 {provisional} 件・反映済み {done} 件", ""]
    if not rows:
        return out + ["質問はまだ無い。", ""]
    out += ["| No | 質問 | 推奨 | 回答 | 状態 |", "| --- | --- | --- | --- | --- |"]
    for row in rows:
        out.append(f"| [{text(row['No'])}](#{anchor(version, row['No'])}) | {text(row['質問'])} "
                   f"| {text(row['推奨'])} | {text(row['回答'])} | {text(row['状態'])} |")
    out.append("")
    for row in rows:
        recommended = row["推奨"].strip()
        options = "<br>".join(f"**{text(option)}**（推奨）" if option.split(":", 1)[0].strip() == recommended
                              else text(option) for option in row["選択肢"].split(QA_OPTION_SEPARATOR))
        reason = "推奨なし" if recommended == QA_NO_RECOMMENDATION else "推奨の理由"
        out += [f"### {text(row['No'])} {{#{anchor(version, row['No'])}}}", "",
                "| 項目 | 内容 |", "| --- | --- |", f"| 質問 | {text(row['質問'])} |", f"| 選択肢 | {options} |",
                f"| {reason} | {text(row['推奨の理由'])} |"]
        out += [f"| {name} | {text(row[name])} |" for name in ("回答", "反映先", "状態", "起票元")]
        if row["費用への影響"].strip():
            out.append(f"| 費用への影響 | {text(row['費用への影響'])} |")
        out.append("")
    return out


def render_qa(docs_dir: Path) -> str:
    out: list[str] = []
    for version, root in versions(docs_dir):
        path, wrong, unverified = lookup(root, SHARED, QA_TABLE)
        for warning in misspelled_problems(docs_dir, wrong, f"{SHARED}/{QA_TABLE}", unverified):
            out += [warning, ""]
        if path is None:
            continue
        try:
            rows = read_qa(path)
        except (OSError, UnicodeDecodeError, csv.Error, ValueError) as e:
            out += [problem(f"{path.relative_to(docs_dir)}: {e}"), ""]
            continue
        out += qa_section(version, rows)
    if not out:
        return "Q&A 表（`docs/v<n>/shared/qa.csv`）はまだ無い。\n"
    return "\n".join(out)


def render_decision_table(docs_dir: Path) -> str:
    """各版の `shared/decision_table.csv` を、見出しの行どおりの表にする（#369）。"""
    return render_shared_table(docs_dir, DECISION_TABLE, "決定表")


def render_infra(docs_dir: Path) -> str:
    """各版の `shared/infra.csv`（基盤要件）を、見出しの行どおりの表にする（#950。描き方は決定表と同じ）。"""
    return render_shared_table(docs_dir, INFRA_TABLE, "基盤要件の表")


def render_glossary(docs_dir: Path) -> str:
    """各版の `shared/glossary.csv`（用語集）を、見出しの行どおりの表にする（#1164。描き方は決定表と同じ）。"""
    return render_shared_table(docs_dir, GLOSSARY_TABLE, "用語集")


def render_shared_table(docs_dir: Path, name: str, title: str) -> str:
    """各版の `shared/<name>` を、見出しの行どおりの表にする（決定表・基盤要件の表・用語集。列は決めない）。"""
    out = table_sections(docs_dir, (SHARED, name), "##")
    if not out:
        return f"{title}（`docs/v<n>/{SHARED}/{name}`）はまだ無い。\n"
    return "\n".join(out)


def table_sections(docs_dir: Path, parts: tuple[str, ...], level: str, only: int | None = None) -> list[str]:
    """各版の `<parts>`（版の中のパス）を、見出しの行どおりの表にして版ごとの節（見出しの深さは `level`）に描く。
    `only` を渡せばその版だけ。表がどの版にも無ければ（綴り違いの警告も無ければ）空。"""
    out: list[str] = []
    for version, root in versions(docs_dir):
        if only is not None and version != only:
            continue
        path, wrong, unverified = lookup(root, *parts)
        for warning in misspelled_problems(docs_dir, wrong, "/".join(parts), unverified):
            out += [warning, ""]
        if path is None:  # 表の無い版は飛ばす
            continue
        try:
            with path.open(newline="", encoding="utf-8-sig") as f:
                reader = csv.reader(f)
                header = next(reader, [])
                body = [row for row in reader if "".join(row).strip()]
            if not any(cell.strip() for cell in header):  # 最初の行が見出し——空なら次の行を繰り上げずに警告
                raise ValueError("見出しの行が無い（最初の行が空）")
        except (OSError, ValueError, csv.Error) as e:  # UnicodeDecodeError は ValueError の子
            out += [problem(f"{path.relative_to(docs_dir)}: {e}"), ""]
            continue
        width = max([len(header)] + [len(row) for row in body])  # 見出しより長い行も切らない
        header = header + [""] * (width - len(header))
        out += [f"{level} v{version}", "", "| " + " | ".join(text(cell) for cell in header) + " |",
                "| " + " | ".join("---" for _ in header) + " |"]
        out += ["| " + " | ".join(text(cell) for cell in row + [""] * (width - len(row))) + " |"
                for row in body]
        out.append("")
    return out


def has_content(directory: Path) -> bool:
    """`.` で始まらない名前を辿って、ディレクトリでない項目に届くか——spec-loop の `merge-versions.py` の `has_content` と同じ判定
    （フックは単独で動くので読み込まない）。読めないフォルダは「在る」とみなす（黙って飛ばさず、入口の判定で警告させる）。"""
    try:
        entries = os.listdir(directory)
    except OSError:  # 読めないフォルダは「在る」側に倒す
        return True
    for entry in entries:
        if entry.startswith("."):
            continue
        path = directory / entry
        if not path.is_dir() or path.is_symlink() or has_content(path):
            return True
    return False


def render_mocks(docs_dir: Path, src: str) -> str:
    """各版の `requirements/mocks/` の UI モックへのリンクを、版ごとの節に描く（#952）。`src` は印を書いたページの `docs/` からのパス。
    登録したフックが出すモックの行（`spec_loop_mocks`。#1098）も、同じ版の節に足す。"""
    extra, out = plugin_mocks(docs_dir)
    out = [line for warning in out for line in (warning, "")]
    known = set()
    for version, root in versions(docs_dir):
        known.add(version)
        added, added_problems = extra.get(version, ([], []))
        mocks, wrong, unverified = lookup_dir(root, REQUIREMENTS, MOCKS)
        for warning in misspelled_problems(docs_dir, wrong, f"{REQUIREMENTS}/{MOCKS}", unverified):
            out += [warning, ""]
        if mocks is None and not added and not added_problems:  # モックの無い版は飛ばす
            continue
        entries: list[str] = []
        if mocks is not None:
            try:
                entries = sorted(os.listdir(mocks))
            except OSError as e:
                out += [problem(f"{mocks.relative_to(docs_dir)}: 一覧を読めない（{e.strerror}）"), ""]
                if not added and not added_problems:
                    continue
        rows, problems = [], []
        for name in entries:
            if name.startswith("."):  # 重ね合わせが読まない名前（.DS_Store など）
                continue
            path = mocks / name
            if path.is_dir():
                try:
                    inside = os.listdir(path)
                except OSError as e:
                    problems.append(problem(f"{path.relative_to(docs_dir)}: 一覧を読めない（{e.strerror}）"))
                    continue
                if not has_content(path):
                    continue  # `.` で始まる名前（.DS_Store）とフォルダだけなら無いのと同じ——重ね合わせも読まない（消したモックの跡）
                if MOCK_ENTRY in inside and (path / MOCK_ENTRY).is_file():  # 綴りどおりの入口だけ（区別しない FS の Index.html を数えない）
                    rows.append((name, (path / MOCK_ENTRY).relative_to(docs_dir).as_posix(), "React（ディレクトリ）"))
                else:
                    problems.append(problem(f"{path.relative_to(docs_dir)}: 入口の {MOCK_ENTRY} が無いので開けない"
                                            f"（React のモックは <画面名>/{MOCK_ENTRY} から開く。spec-loop の references/tree.md の「UI モック」）"))
            elif name.endswith(MOCK_HTML):
                rows.append((name[:-len(MOCK_HTML)], path.relative_to(docs_dir).as_posix(), "HTML"))
            else:
                problems.append(problem(f"{path.relative_to(docs_dir)}: UI モックの形でない（HTML は <画面名>{MOCK_HTML}、"
                                        f"React は <画面名>/{MOCK_ENTRY}。spec-loop の references/tree.md の「UI モック」）"))
        rows += added
        problems += added_problems
        if not rows and not problems:
            continue
        out += [f"## v{version}", ""]
        if rows:
            out += ["| モック | 形式 |", "| --- | --- |"]
            for name, path, kind in rows:
                target = posixpath.relpath(path, posixpath.dirname(src) or ".")
                out.append(f"| [{text(name)}]({quote(target)}) | {text(kind)} |")
            out.append("")
        for warning in problems:
            out += [warning, ""]
    for version in sorted(set(extra) - known):
        out += [problem(f"v{version}: 登録したフックがモックの行を出したが、docs/v{version}/ が無い"), ""]
    if not out:
        return f"UI モック（`docs/v<n>/{REQUIREMENTS}/{MOCKS}/`）はまだ無い。\n"
    return "\n".join(out)


def plugin_mocks(docs_dir: Path) -> tuple[dict[int, tuple[list[tuple[str, str, str]], list[str]]], list[str]]:
    """登録したフックの `spec_loop_mocks` が出すモックの行を、版ごとに (行, 注意書き) にまとめる。形に合わない行は注意書きにする。
    行は (名前, サイトの中の場所, 形式)。登録が無ければ空。"""
    found: dict[int, tuple[list[tuple[str, str, str]], list[str]]] = {}
    loose: list[str] = []
    for name, module in plugins():
        port = getattr(module, MOCKS_PORT, None)
        if port is None:
            continue
        for entry in port(docs_dir) or []:
            version = entry.get("version") if isinstance(entry, dict) else None
            if not isinstance(version, int) or isinstance(version, bool):
                loose.append(problem(f"{PLUGINS_DIR}/{name}: {MOCKS_PORT} の行に版の番号（version）が無い: {entry!r}"))
                continue
            rows, problems = found.setdefault(version, ([], []))
            if isinstance(entry.get("problem"), str) and entry["problem"].strip():
                problems.append(problem(f"v{version}: {entry['problem']}（{PLUGINS_DIR}/{name}）"))
                continue
            label, path, kind = entry.get("name"), entry.get("path"), entry.get("kind")
            if not (isinstance(label, str) and label.strip() and isinstance(kind, str) and isinstance(path, str)
                    and path and not path.startswith("/") and ".." not in path.split("/") and "\\" not in path):
                problems.append(problem(f"v{version}: {PLUGINS_DIR}/{name} の {MOCKS_PORT} の行の形が違う"
                                        f"（name・path（サイトの中の相対の場所）・kind が要る）: {entry!r}"))
                continue
            rows.append((label, path, kind))
    return found, loose


# ---- レビューの目次（`review` の印。#1795）

REMOVED = "removed.csv"
SCREENS = "screens"

# 項目の並びと出どころ——spec-loop の references/tree.md の「ドキュメントのツール」の「レビューの目次」の表の写し
# （フックは正本リポジトリへ写されて単独で動くので読み込まない。テストが突き合わせる）。
# 項目は (アンカーの名前, 見出し, 出どころ)。出どころは (種類, 版の中のパス, 表示用のページ)——種類は REVIEW_KINDS
REVIEW_ITEMS = [
    ("overview", "概要", [("表", "requirements/purposes.csv", None), ("表", "shared/stakeholders.csv", None),
                          ("表", "shared/glossary.csv", "glossary.md")]),
    ("features", "機能", [("表", "requirements/features.csv", None), ("表", "shared/decision_table.csv", "decision-table.md")]),
    ("ui", "UI とモック", [("画面", "requirements/screens", None), ("モック", "requirements/mocks", "mocks.md")]),
    ("data", "データ構造", [("表", "requirements/entities.csv", None), ("表", "requirements/crud.csv", None),
                            ("図", "requirements/er.svg", None)]),
    ("roles", "権限", [("表", "requirements/roles.csv", None)]),
    ("integration", "外部連携", [("表", "requirements/io.csv", None), ("表", "requirements/io-layout.csv", None),
                                 ("表", "requirements/reports.csv", None), ("表", "requirements/jobs.csv", None)]),
    ("business-flows", "業務フロー", [("業務フロー", "requirements/flows", None)]),
    ("operations", "運用フロー", [("表", "requirements/operations.csv", None)]),
    ("system", "システム構成", [("図", "shared/infra.svg", None), ("表", "shared/infra.csv", "infra.md"),
                                ("表", "shared/nfr.csv", None)]),
    ("migration", "移行", [("表", "requirements/migration.csv", None)]),
    ("acceptance", "受入", [("表", "requirements/acceptance.csv", None)]),
    ("out-of-scope", "範囲の外", [("文書", "spec/scope.md", None)]),
    ("cost-schedule", "費用とスケジュール", [("表", "feasibility/estimate.csv", None), ("表", "feasibility/schedule.csv", None)]),
    ("changes", "前の版からの変更", [("変更", REMOVED, None)]),
]
# 種類ごとの、出どころが無いときの文（黙って空にしない。#1795）
REVIEW_KINDS = {"表": "表が無い（未検討）", "図": "図が無い（未検討）", "業務フロー": "図が無い（未検討）",
                "文書": "文書が無い（未検討）", "画面": "画面の表が無い（未検討）", "モック": "モックが無い（未検討）",
                "変更": "前の版が無い（v1 だけ）"}
# 出どころがディレクトリの種類（見出しに `/` を付ける）
REVIEW_DIRS = ("画面", "モック", "業務フロー")
REVIEW_ANCHOR = "review-"
FLOW_SOURCE = ".bpmn"
FLOW_EXPORT = ".svg"
PROSE = ".md"


def site_link(path: str, src: str) -> str:
    """`docs/` からのパス `path` を、印を書いたページ（`src`）からの相対のリンク先にする。"""
    return quote(posixpath.relpath(path, posixpath.dirname(src) or "."))


def visible(directory: Path) -> list[str]:
    """`.` で始まらない名前の一覧（名前の順）。読めなければ例外を上げる。"""
    return sorted(name for name in os.listdir(directory) if not name.startswith("."))


def review_files(docs_dir: Path, path: str, src: str) -> tuple[list[str], bool]:
    """版の中の 1 つのファイル（図・文書）へのリンクを、在る版ごとに描く。"""
    out, links = [], []
    parts = tuple(path.split("/"))
    for version, root in versions(docs_dir):
        found, wrong, unverified = lookup(root, *parts)
        out += [line for warning in misspelled_problems(docs_dir, wrong, path, unverified) for line in (warning, "")]
        if found is not None:
            links.append(f"[v{version}]({site_link(found.relative_to(docs_dir).as_posix(), src)})")
    if links:
        out += ["・".join(links), ""]
    return out, bool(links)


def review_dir(docs_dir: Path, path: str, src: str, kind: str) -> tuple[list[str], bool]:
    """版の中のディレクトリ（業務フローの図・画面の表）の中身へのリンクを、在る版ごとに描く。"""
    out, found_any = [], False
    parts = tuple(path.split("/"))
    for version, root in versions(docs_dir):
        directory, wrong, unverified = lookup_dir(root, *parts)
        out += [line for warning in misspelled_problems(docs_dir, wrong, path, unverified) for line in (warning, "")]
        if directory is None or not has_content(directory):
            continue
        found_any = True
        try:
            names = visible(directory)
        except OSError as e:
            out += [problem(f"{directory.relative_to(docs_dir)}: 一覧を読めない（{e.strerror}）"), ""]
            continue
        files = [name for name in names if (directory / name).is_file()]
        if kind == "業務フロー":
            exports = [name for name in files if name.endswith(FLOW_EXPORT)]
            missing = [name for name in files if name.endswith(FLOW_SOURCE) and name[:-len(FLOW_SOURCE)] + FLOW_EXPORT not in files]
            items = [f"[{text(name[:-len(FLOW_EXPORT)])}]({site_link((directory / name).relative_to(docs_dir).as_posix(), src)})"
                     for name in exports] + [f"{text(name)}（書き出しの `.svg` が無い）" for name in missing]
            empty = "図（`.bpmn` と書き出しの `.svg`）は無い"
        else:  # 画面——直下の散文の仕様書（screen-spec の `requirements/screens/<slug>.md`）
            items = [f"[{text(name[:-len(PROSE)])}]({site_link((directory / name).relative_to(docs_dir).as_posix(), src)})"
                     for name in files if name.endswith(PROSE)]
            empty = "画面の仕様書（`.md`）は無い（表だけ）"
        out += [f"- v{version}: " + ("・".join(items) if items else empty), ""]
    return out, found_any


def review_mocks(docs_dir: Path, page: str, src: str) -> tuple[list[str], bool]:
    """UI モック——手で書いたモック（`requirements/mocks/`）か、画面の表から作るモック（`requirements/screens/`。
    登録したフックが `mocks.md` に足す。#1098）がどれかの版に在れば、モックのページへリンクする。モックは描かない。"""
    present, out = False, []
    for _, root in versions(docs_dir):
        for parts in ((REQUIREMENTS, MOCKS), (REQUIREMENTS, SCREENS)):
            directory, wrong, unverified = lookup_dir(root, *parts)
            # 綴り違い・一覧を読めないフォルダは、ほかの出どころと同じく警告する（黙って「無い」と読まない）
            out += [line for warning in misspelled_problems(docs_dir, wrong, "/".join(parts), unverified) for line in (warning, "")]
            present = present or (directory is not None and has_content(directory))
    if not present:
        return out, False
    if (docs_dir / page).is_file():
        return out + [f"[UI モックのページ]({site_link(page, src)})（版ごとの節）", ""], True
    return out + [f"UI モックのページ（`{page}`）がサイトに無いので、モックへのリンクを描けない（雛形の `docs/{page}` を写す）", ""], True


def review_changes(docs_dir: Path) -> tuple[list[str], bool]:
    """前の版からの変更——v2 以降の版のディレクトリに置いたもの（差分だけを置く決まり。spec-loop の references/versions.md）と、
    その版の `removed.csv`。重ね合わせは読み込まない（フックは単独で動く）。"""
    out = []
    later = [(version, root) for version, root in versions(docs_dir) if version >= 2]
    for version, root in later:
        placed: list[str] = []
        problems: list[str] = []

        def walk(directory: Path) -> None:
            try:
                names = visible(directory)
            except OSError as e:
                problems.append(problem(f"{directory.relative_to(docs_dir)}: 一覧を読めない（{e.strerror}）"))
                return
            for name in names:
                path = directory / name
                if path.is_dir() and not path.is_symlink():
                    walk(path)
                else:
                    placed.append(path.relative_to(root).as_posix())

        walk(root)
        out += [f"### v{version}", ""]
        out += [line for warning in problems for line in (warning, "")]
        removed = [name for name in placed if name == REMOVED]
        placed = [name for name in placed if name != REMOVED]
        out += [f"置いたもの（足した・変えたもの）: {len(placed)} 件", ""]
        out += [f"- `{text(name)}`" for name in placed] + ([""] if placed else [])
        if removed:
            out += ["消したもの（`removed.csv`）:", ""]
            out += table_sections(docs_dir, (REMOVED,), "####", only=version)
    return out, bool(later)


def render_review(docs_dir: Path, src: str) -> str:
    """レビューの目次（#1795）——REVIEW_ITEMS の並びの目次と、項目ごとの節。`src` は印を書いたページの `docs/` からのパス。"""
    out = ["項目ごとに、正本のどの表・図・文書に描かれているかを並べる。置いていないものは「無い（未検討）」と書く（黙って空にしない）。", ""]
    out += [f"{index}. [{text(title)}](#{REVIEW_ANCHOR}{name})" for index, (name, title, _) in enumerate(REVIEW_ITEMS, 1)]
    out.append("")
    for name, title, sources in REVIEW_ITEMS:
        out += [f"## {text(title)} {{#{REVIEW_ANCHOR}{name}}}", ""]
        for kind, path, page in sources:
            if kind == "変更":
                body, present = review_changes(docs_dir)
                out += body if present else [REVIEW_KINDS[kind], ""]
                continue
            out += [f"### `{path}{'/' if kind in REVIEW_DIRS else ''}`", ""]
            if kind == "表":
                parts = tuple(path.split("/"))
                present = any(lookup(root, *parts)[0] is not None for _, root in versions(docs_dir))
                if present and page is not None and (docs_dir / page).is_file():  # 表はページに任せ、リンクだけ描く
                    body = [f"[表示用のページ]({site_link(page, src)})（版ごとの節）", ""]
                else:
                    body = table_sections(docs_dir, parts, "####")
            elif kind in ("図", "文書"):
                body, present = review_files(docs_dir, path, src)
            elif kind == "モック":
                body, present = review_mocks(docs_dir, page, src)
            else:
                body, present = review_dir(docs_dir, path, src, kind)
            out += body if present else body + [REVIEW_KINDS[kind], ""]
    return "\n".join(out)


RENDERERS = {
    "qa": render_qa,
    "decision_table": render_decision_table,
    "infra": render_infra,
    "glossary": render_glossary,
}
# リンクを印のページからの相対で書く描画関数（ページの `docs/` からのパスも受け取る）
PAGE_RENDERERS = {
    "mocks": render_mocks,
    "review": render_review,
}


def qa_numbers(docs_dir: Path) -> list[tuple[int, set[str]]]:
    """版ごとの Q&A 表の番号。読めない表は空（警告は Q&A 表のページを描くときに出る）。
    綴りだけ違う名前で届く表は読まない（`lookup`。#514）——その番号は「表に無い番号」としてリンクにしない。"""
    found = []
    for version, root in versions(docs_dir):
        path, _, _ = lookup(root, SHARED, QA_TABLE)
        if path is not None:
            try:
                # 空白を落とさない——Q&A 表のアンカーも落とさずに作るので、落とすとリンクがアンカーに当たらない（警告に回す）
                found.append((version, {row["No"] for row in read_qa(path)}))
            except (OSError, ValueError, csv.Error):  # UnicodeDecodeError は ValueError の子
                found.append((version, set()))
    return found


def link_numbers(content: str, src_path: str, target: str, docs_dir: Path) -> str:
    """描いた HTML の文字の中の Q&A の番号を、`target`（Q&A 表のページの URL）のアンカーへのリンクにする。"""
    top = src_path.split("/", 1)[0]
    limit = int(top[1:]) if VERSION.fullmatch(top) and "/" in src_path else None
    tables = [(version, numbers) for version, numbers in qa_numbers(docs_dir) if limit is None or version <= limit]
    scope = (f"v1〜v{limit} のどの版" if limit is not None else "どの版") + "の Q&A 表"
    unknown: list[str] = []

    def link(match: re.Match) -> str:
        number = match.group(0)
        version = next((version for version, numbers in reversed(tables) if number in numbers), None)
        if version is None:
            if number not in unknown:
                unknown.append(number)
            return number
        return f'<a href="{html.escape(target + "#" + anchor(version, number))}">{number}</a>'

    def link_text(between: str) -> str:
        """文字の中の番号をリンクにする。素の URL の中は変えない（#341）。"""
        parts, start = [], 0
        # 全角の文字で終えた URL の残りから探し直す（残りの中の次の URL も見る）
        while (url := URL.search(between, start)) is not None:
            end = url.start() + url_end(url.group(0))
            parts += [QA_NUMBER.sub(link, between[start:url.start()]), between[url.start():end]]
            start = end
        return "".join(parts + [QA_NUMBER.sub(link, between[start:])])

    out, last = [], 0
    inside = {name: 0 for name in UNLINKED}  # 開いている要素の数（入れ子・閉じ忘れの多い HTML でも数で追う）
    for match in MARKUP.finditer(content):
        between = content[last:match.start()]
        out += [between if any(inside.values()) else link_text(between), match.group(0)]
        last = match.end()
        name = (match.group(2) or "").lower()
        if name in inside and not match.group(0).endswith("/>"):
            inside[name] = max(inside[name] - 1, 0) if match.group(1) else inside[name] + 1
    between = content[last:]
    out.append(between if any(inside.values()) else link_text(between))
    for number in unknown:
        log.warning("spec-loop: %s: %s は %sにも無いので、リンクにしない（読めない表は数えない）",
                    src_path, number, scope)
    return "".join(out)


def page_path(page) -> str:
    return getattr(page.file, "src_uri", page.file.src_path).replace("\\", "/")


def spec_loop_page_markdown(markdown: str, page, config, files) -> str:
    docs_dir = Path(config["docs_dir"])

    def replace(match: re.Match) -> str:
        name = match.group("name")
        if name in PAGE_RENDERERS:
            return PAGE_RENDERERS[name](docs_dir, page_path(page))
        renderer = RENDERERS.get(name)
        if renderer is None:
            return problem(f"{page.file.src_path}: 知らない印 `spec-loop: {name}`（知っているのは {', '.join([*RENDERERS, *PAGE_RENDERERS])}）")
        return renderer(docs_dir)

    if any(match.group("name") == "qa" for match in MARKER.finditer(markdown)):
        qa_pages.add(page_path(page))
    else:
        qa_pages.discard(page_path(page))
    return MARKER.sub(replace, markdown)


def spec_loop_page_content(content: str, page, config, files) -> str:
    src_path = page_path(page)
    qa = files.get_file_from_path(QA_PAGE)
    if src_path in qa_pages or qa is None:
        return content
    return link_numbers(content, src_path, qa.url_relative_to(page.file), Path(config["docs_dir"]))


# ---- ほかのプラグインのフックを登録する口（#1098）

_plugins: dict[Path, list[tuple[str, object]]] = {}


def plugins_dir() -> Path:
    return Path(__file__).resolve().parent / PLUGINS_DIR


def plugins() -> list[tuple[str, object]]:
    """登録したフック（`spec_loop_plugins/*.py`）を名前の順に読み込む（1 度だけ）。(ファイルの名前, モジュール) の一覧。
    ディレクトリが無ければ空。読み込めないファイルは警告して飛ばす。"""
    directory = plugins_dir()
    if directory in _plugins:
        return _plugins[directory]
    loaded: list[tuple[str, object]] = []
    _plugins[directory] = loaded
    try:
        names = sorted(os.listdir(directory))
    except FileNotFoundError:
        return loaded
    except OSError as e:
        log.warning("spec-loop: hooks/%s: 一覧を読めないので、登録したフックを読み込まない（%s）", PLUGINS_DIR, e.strerror)
        return loaded
    for name in names:
        path = directory / name
        if name.startswith((".", "_")) or not name.endswith(".py") or not path.is_file():
            continue
        try:
            spec = importlib.util.spec_from_file_location(f"spec_loop_plugin_{name[:-3]}", path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        except Exception as e:  # noqa: BLE001 — 登録したフックの誤りで spec-loop のページまで止めない
            log.warning("spec-loop: hooks/%s/%s: 読み込めないので飛ばす（%s: %s）", PLUGINS_DIR, name, type(e).__name__, e)
            continue
        loaded.append((name, module))
    return loaded


def dispatch(event: str, item, **kwargs):
    """登録したフックの `event` を名前の順に呼ぶ。最初の引数を受けるイベントは、返した値（None でなければ）を次に渡す。"""
    first, _ = EVENTS[event]
    for _, module in plugins():
        handler = getattr(module, event, None)
        if handler is None:
            continue
        result = handler(item, **kwargs) if first else handler(**kwargs)
        if first and result is not None:
            item = result
    return item


def on_config(config):
    return dispatch("on_config", config)


def on_pre_build(config) -> None:
    dispatch("on_pre_build", None, config=config)


def on_files(files, config):
    return dispatch("on_files", files, config=config)


def on_nav(nav, config, files):
    return dispatch("on_nav", nav, config=config, files=files)


def on_page_markdown(markdown: str, page, config, files) -> str:
    return dispatch("on_page_markdown", spec_loop_page_markdown(markdown, page, config, files), page=page, config=config, files=files)


def on_page_content(content: str, page, config, files) -> str:
    return dispatch("on_page_content", spec_loop_page_content(content, page, config, files), page=page, config=config, files=files)


def on_post_page(output: str, page, config) -> str:
    return dispatch("on_post_page", output, page=page, config=config)


def on_post_build(config) -> None:
    dispatch("on_post_build", None, config=config)

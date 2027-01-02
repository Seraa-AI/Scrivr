# Word column probes

`make_probes.py` writes one .docx per case into `c/`, beside itself. `word.txt` is
where Word for Mac 16.111 drew each word, read with `pdfwords.swift` from the PDF
Word saved: per page and x in points, the lines (counted in the 20pt lines every
paragraph is set in, ten to a page) and the paragraphs on them. The page is 468pt
wide between its margins. A label broken over several lines shows as its letter.

What they settle:

- A section has exactly the columns it says, however narrow (`n10`, `n12`,
  `n12gap0`), and no more than 45 (`n50` is drawn as `n45gap0`).
- `w:space` left out is 36pt (`nospace`).
- Gaps that leave no width (`gaphuge`) still give every column, 0.7pt wide and
  past the page's edge.
- `equalWidth="0"` takes each `w:col`'s own width (`unequal`), and a paragraph split
  between two of them is broken afresh to each width (`unsplit`). A `num` that
  disagrees with the `w:col` count keeps the columns that are given (`mismatch`).
- A page break inside a section goes on in the first column of the next page
  (`pagebreak`, `pbbefore`).
- Below a full-width title both columns start as high, and the next page is
  full height (`title`).
- Widow control, on by default, works at a column's foot as at a page's
  (`widow`, `widowend`, against `widowoff`); keep-with-next too (`keepnext`).
- A table wider than its column keeps its width (`tablewide`).
- A nested list keeps each level's indent whole, however narrow the column
  (`nest3` to `nest7`, from `make_nested_list_probes.py`, positions in
  `word-nested-lists.txt`): text with no room for a word is set a letter to a
  line, past the column's edge when the indent is.

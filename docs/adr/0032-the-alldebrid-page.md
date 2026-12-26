# ADR 0032 — The AllDebrid page

- **Status**: accepted; it supersedes in part [ADR 0016](./0016-the-magnets-of-the-account.md): the panel, `inScia` in point 1, and the request of point 4 (the amendment of #596)
- **Date**: 2026-12-26

## Context

[ADR 0016](./0016-the-magnets-of-the-account.md) put the magnets of the connected AllDebrid account in a panel of 320 px beside the list. The owner still opens alldebrid.com for the rest: to delete a magnet or start it again, to send a `.torrent` file, to see when premium ends, for the links saved there. On 26 December 2026 they asked for a page of Scia for it (#591): "Una pagina di Scia dedicata ad AllDebrid, visibile solo quando AllDebrid è connesso, da cui posso fare tutto quello che oggi faccio su alldebrid.com, così non devo più aprire il sito."

A row of 320 px has no room for more than one action, and in a narrow window the panel already covered the list (#569). But the first rule of Scia's interface is one screen, one field, one list, and a second screen has to earn its place.

## Decision

The owner's, one by one (#591), but for what is said to be the team's.

1. **The page takes the list's place, in the same window.** One button of the title bar leads to it, "AllDebrid", and back, "Back to downloads". It is there only while AllDebrid is connected, as the panel's was. The field above is one, and stays: what is pasted while the page is shown brings the list back, where it appears.
2. **The list says what Scia is doing, the page what is on AllDebrid.** Nothing is shown on both with its numbers. A magnet of the account that is in Scia's list says on the page "In Scia's list", and its "Show" leads to its row. "Download" on a ready one leaves the person on the page, to take others.
3. **The magnets are in three groups**, each with its count: ready, being fetched, failed (#213's first point). Newest first in each.
4. **The page is AllDebrid's alone.** Nothing in it is made for a second service: there is one.
5. **A download names the magnet of the account it came from** (the team's, for point 2): `accountMagnet` on a download and on a magnet, the service's id, `null` for whatever came another way. `inScia` leaves the answer of `GET /magnets/account`. It was true only while the magnet's own row waited in the list, and went back to false the moment its files took its place, when "Download" was offered again; and it was up to five seconds old. The page now reads where a magnet is from the list itself, which it hears four times a second.
6. **The list stays laid out under the page, out of sight and out of reach** (the team's, as #569 did under the panel): it comes back as it was, scroll, selection and search included. The region that says what happens in the list is outside it, and is heard on both.
7. **A group draws its first 20** (the team's), and the rest at "Show all": an account holds up to 1,000 magnets, and the groups under a long one stay in reach.

What ADR 0016 decided of the asks stands: only while the page is shown and the window visible, every five seconds, one at a time.

## Alternatives considered

- **A larger panel.** It keeps one screen, but every action still has to fit beside the list, and where the window is narrow the panel is a page in all but name.
- **A window of its own.** Two windows to find and to close, for something looked at now and then.
- **The magnets of the account as rows of the list.** The list would hold what Scia is not doing: up to 1,000 rows that never move, among the downloads.
- **A page for any debrid service.** There is one service; a shape for two would be guessed.

## Consequences

- "One screen, one field, one list" now reads: one field and one list, and the page of an account for who connected one. Who has not connected AllDebrid sees no change.
- Files downloaded before this change name no magnet: the page offers "Download" for theirs, as the panel did.
- An older Scia that reads the newer `state.json` drops `accountMagnet`, and nothing else.
- What else the page holds comes in its own steps (#593 to #598).

## Amendment — a magnet deleted and started again from the page (2026-12-26, #594)

The owner's, of the same day (#591):

- **"Delete" on the page takes a magnet off the AllDebrid account**, at a second press on the button, which then says "Delete from AllDebrid". "Remove" in Scia's list still leaves the account as it is ([ADR 0014](./0014-magnets-through-a-service.md), point 5): the list is Scia's, the page is the account's.
- **A failed magnet has "Start again"**, which asks AllDebrid to fetch it once more, at one press: nothing is lost by it.
- **A magnet in Scia's list is not deleted from the page**, only shown the way to: its files may still be on their way, and whether AllDebrid goes on serving them once the magnet is gone is not known. The engine refuses it too. Files added by a Scia older than this page name no magnet: theirs is offered Delete, as it is offered Download, and the engine cannot tell.

The team's:

- `POST /magnets/account/delete` and `/restart` take `{ ids }` and answer what became of each, so that several rows (#596) are one request to the engine. AllDebrid is asked one magnet at a time: its documentation takes a list of them for a restart alone, and says nothing of what a list half refused answers.
- Neither is asked twice by itself. A request whose answer was lost may have been obeyed, and the account, read again at once, says so.
- The focus of a magnet the person deleted goes to the next Delete of its group, so that several are deleted without looking for it. A magnet that changed group keeps the focus, on the same button, where it went; one that left by itself gives it to the heading. A press on its way never lands on another magnet.

## Amendment — the links saved on the account (2026-12-26, #595)

The owner's, of the same day (#591):

- **The links saved on AllDebrid are on the page**, under the magnets, each with Download, as if it were pasted, and with Delete at a second press. **"Save links", a button of the page, opens a field of its own**: what is pasted there is saved on AllDebrid and not downloaded.

The team's:

- **A saved link is a bookmark.** It stays on the account once downloaded, and can be deleted while its download is in Scia's list: nothing of Scia's goes through it, unlike a magnet.
- It is "In Scia's list" when a download there was added by the same link. A link that opened into several files is known in the list by its files alone: the page says it is in the list until it is closed, and offers Download again when it is opened next.
- The links are asked for when the page opens, when Settings closes and after a change made there, also one with no answer, which AllDebrid may have made all the same; not every five seconds: nothing about them moves by itself.
- `GET` and `POST /integrations/:id/links`, and `POST /integrations/:id/links/delete`: the link is in the body, never in an address, and none is written in the log. One link a request when saving, so that one AllDebrid does not take is told from the others and stays in the field.
- A magnet is not a link AllDebrid saves: it stays in the field, which says so.
- What was typed while the others were on their way stays in the field. Of links not saved once their field is closed, a notice says how many and why.

## Amendment — several rows at once (2026-12-26, #596)

The owner's, of the same day (#591): several rows of the page are selected and acted on at once, in the first version of the page.

The team's:

- **They are selected as the list's are** (#411), by the same code: the page's rows are a grid with one Tab stop, walked with the arrows; the same keys and the same presses select. Magnets and saved links are selected together, across the groups. The groups are drawn one by one, and are one selection.
- **Only a row that is drawn is selected.** Ctrl+A in a group of a hundred takes the twenty it draws, until "Show all": nothing unseen is deleted.
- **The bar takes the place of the page's heading line**, with what the rows' own buttons do: Download, Start again, Delete. Each says how many of the selected it acts on when it leaves some out.
- **A Delete leaves out the magnets that are in Scia's list, and its question says so**: "Delete 8, not the 2 in Scia's list". Saved links go also then, as from their own row.
- **What AllDebrid refused is still selected**, unless the person selected something else meanwhile, and is counted in one notice, with the cause where the whole request failed.
- **`POST /magnets/account/take` takes the place of `POST /magnets/account/:id`** (ADR 0016, point 4): `{ ids }`, answered one by one as a deletion is, out of one answer of AllDebrid and in one change of the list. A magnet not ready is `NOT_READY`. One whose files are in the list is `IN_LIST` too, and not only one still waited for: it can be taken again once those rows are removed, where ADR 0016 ("Consequences") had it downloaded a second time.
- AllDebrid takes 12 requests a second and 600 a minute, and one deletion is one request. Scia leaves 110 ms between two of them, 545 a minute at most, which leaves room for what the page and the list ask meanwhile. A hundred magnets take about eleven seconds, and their rows leave as the page reads the account again, every five.

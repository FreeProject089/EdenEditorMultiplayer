# Copies and merges

Work on your own copy to try something without touching the mission everyone sees. Merge it back if it was a good idea.

Everyone starts on `main`. Copies live in the **Work** tab, card **Copies and branches**.

## How do I start my own copy?

Press **My own copy**, or Ctrl+Shift+C. You move onto a copy named after you; the others stay on `main`. Nothing you do there reaches `main`, and your pings reach only people on your copy.

## How do I bring my copy back into main?

Press **Merge mine**, or Ctrl+Shift+M. Merging into `main` needs the host or an admin: an editor asks one of them.

## What else can I do with copies?

Select a copy in the card's list, then:

| Button | What it does |
|---|---|
| **Switch to** | Moves you onto that copy. A [safety copy](versions.md#safety-copies) of your scene is kept first |
| **New…** | Makes a copy of `main` under the name you type |
| **Merge into…** | Merges the selected copy into another one |
| **Delete** | Deletes it, after asking. No undo |

The **People** tab shows which copy each member is on.

## Who can merge and delete?

| Action | Who |
|---|---|
| Merge into `main` | Host or admin |
| Merge into another copy | Its author, host or admin |
| Delete a copy | Its author, host or admin |

`main` cannot be deleted, nor a copy that others were made from. Members on a deleted copy go back to `main`. A copy merges once.

<a id="merge-conflicts"></a>

## The merge stopped on conflicts. What now?

A conflict is something changed on both sides, such as the helipad moved on your copy and on `main`. The merge changed nothing yet. The **Merge conflicts** card shows the count.

Pick the winner, then the merge runs again:

- Row by row: select a row, press **Copy** or **Target**, then **Apply**.
- All at once: **All: copy** or **All: target**.

"Copy" is the copy you merge from, "target" the one you merge into. Everything without a conflict merges either way.

![The Merge conflicts card with three conflicts](../images/dock-merge-en.png)

In full: [Branches and merge](../dev/sync.md).

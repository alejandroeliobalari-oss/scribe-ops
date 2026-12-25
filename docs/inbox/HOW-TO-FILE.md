# Send Roster changes from your phone

Write what you want changed as a GitHub issue. Every 3 hours in the daytime Claude reads new ones, writes and stress-tests a
clear spec, asks you anything unclear (as question cards in the Claude project), asks your OK on bigger changes, builds the change as a pull request
and tracks it until you merge.

## One-time setup (2 minutes)

1. Install the **GitHub** app (Play Store) and sign in as `alejandroeliobalari-oss`.
2. Open the repo **scribe-ops** and tap the star so it's in your Home list.
3. Optional: bookmark this link to jump straight to a new request:
   https://github.com/alejandroeliobalari-oss/scribe-ops/issues/new?template=change-request.yml

## File a change

1. In the app: **scribe-ops > Issues > + (New) > Change request**.
   (Or open the bookmark above in the browser.)
2. Fill in what you can. Only "What do you want instead?" is required. Rough notes are fine.
3. **Screenshots**: tap in the Screenshots box, then the image/attach button, and pick screenshots.
   You can add several.
4. Tap **Create**. Done.

Tips
- One change per issue is best. A list works too: Claude splits it into separate issues.
- **No patient information**, in text or screenshots. The repo is public, so anything you post is visible to
  anyone with the link. Crop out scribe phone numbers and personal emails too.
- Want to add something later? Comment on the issue.

## What happens next

| You'll see label | Meaning |
|---|---|
| `status: inbox` | Waiting for the next run |
| `status: needs answer` | Claude asked you something (card in the project + comment) |
| `status: awaiting OK` | Bigger change: tap Approve on the card to build it |
| `status: ready` | Spec written, queued to build |
| `status: building` | Claude is building it |
| `status: review` | A pull request is waiting for you |
| closed | Merged and live on Roster |

To review: open the pull request linked on the issue, look at the screenshots, then **Merge** (or comment
what to change). Merging deploys it to Roster automatically and closes the issue.

The **Roster inbox board** issue shows everything by column; Claude updates it every run.

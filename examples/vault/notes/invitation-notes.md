---
kind: note
title: Invitation implementation notes
roles: [implementer, reviewer]
compress: true
---

## Acceptance background

The invitation acceptance page is opened from a link delivered by email. Users often open the same invitation in several browser tabs, and sometimes a mobile mail app opens the link before the user switches to a desktop browser. Keeping acceptance idempotent lets each successful attempt reach the same workspace and avoids creating duplicate memberships. The existing workspace landing screen can handle the successful response without a separate confirmation page.

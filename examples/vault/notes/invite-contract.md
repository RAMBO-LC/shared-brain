---
kind: decision
title: Invitation acceptance contract
roles: [implementer, reviewer, qa]
---

## Expiry and retry

Invitation links expire after 24 hours. The clock starts at creation time. The API returns the same membership on a retry after successful acceptance, including when the browser resends the request.

## Screen states

An expired link shows a request-new-invite action. An already accepted link routes to the existing workspace. The form keeps the submit button disabled while a request is in flight.

## Evidence

See [[invitation-notes]] for the implementation notes.

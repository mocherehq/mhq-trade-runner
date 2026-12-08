# MHQ trade runner

This repository only runs trading bots for MHQ Automates clients, on GitHub's free
runners. It holds **no password, key or client data**. Each run asks MHQ for its
settings, proving who it is with GitHub's own identity token, and connects to
Deriv with a one-time address that MHQ gives it.

The code here is a copy made by MHQ's `scripts/sync-runner.mjs`. Do not edit it here.

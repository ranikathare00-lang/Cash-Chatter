---
name: Browser video export timing
description: Timing constraints when exporting the Cash Chatter browser animation to a video file.
---

Preserve each screencast frame's capture timestamp and align capture to the animation's recording lifecycle markers. Do not distribute captured frames uniformly across the runtime.

**Why:** Browser screencasts emit fewer frames during low-motion holds. Assigning one average frame rate to these captures compresses or stretches individual scenes, even when the output file has the correct total duration.

**How to apply:** For manual browser-video exports, use timestamp-aware frame durations before converting to a constant output frame rate. Sample the exported opening and every later scene at their scripted times, not just the file's duration and dimensions.

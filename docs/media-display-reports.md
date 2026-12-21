# Desktop verification guide

The app starts on the display under the pointer. Window coordinates use logical display units. Moving the window, removing a monitor or changing scaling fits it into the available work area. Full-screen and maximized windows are left to the OS until restored. The app does not switch physical graphics cards.

If an older Mac has blank frames or driver instability, quit completely and start from source with `npm run start:desktop -- --software-rendering`. This opts out of GPU acceleration for this launch. Software compositing reduces motion automatically. Check CPU load before making this a routine workaround. Relaunch normally to restore the default.

## Release checks on actual hardware

1. Test on Intel and Apple silicon. Launch on a secondary monitor to the left of the laptop. Change resolution, move between different scales, unplug the display, restore from full screen and wake from sleep. Confirm the title bar and controls stay reachable.
2. Run automatic media checks both alone and within recovery. Deny permission, leave a prompt unanswered, unplug a USB camera, try a busy microphone and repeat with headphones. Confirm the controls recover and capture stops. Confirm a late permission grant releases the device. A stalled OS driver or frozen renderer cannot be recovered by JavaScript timers alone.
3. Save a run in each theme. Open its PDF, then compare device details, warnings and timestamps against the text and JSON exports. Check translated labels and a right-to-left locale. Verify the fallback by simulating a failed print in a test build.

## Output review

- Desktop summary.pdf uses the active palette at completion, local app fonts and a single landscape Letter page. It prioritizes issues and limits visible rows. Shortened text and omitted rows require the full report. Translations retain a separate English fallback.
- CLI, local browser and failed desktop printing use the standalone dark PDF with built-in fonts. These do not follow desktop theme preferences.
- summary.txt and summary.ansi share the task list and device details. ANSI adds terminal styling. Both are English. They are not page-layout formats.
- report.json is the structured sanitized record. Check device_tests, tasks, checks and triage for detail. A pending speaker confirmation clears the previous stored speaker result and appears as untested until confirmed. Run again after confirmation to include it in a new report.
- Existing files and historical reports are not restyled. Sample PDFs use synthetic data.

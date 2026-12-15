# RedenCut manual update test · Apple Silicon

This kit tests 0.0.1 → 0.0.2 using a local server and a separate test profile.
Keep the installer, launcher and `updates/` together; leave the ZIP inside `updates/` compressed.
Use only the files from one workflow attempt.

## Install and start

1. Quit any running copies of RedenCut.
   Open `RedenCut-0.0.1-arm64.dmg` and copy `RedenCut.app` into a new writable folder such as `~/Applications/RedenCut Update Test/`.
   Do not use the Applications shortcut, replace your normal app or run from the mounted image.
   Eject the image and wait to launch the copy.
2. Check `python3 --version` in Terminal.
   Use Python 3.7 or newer; if unavailable, install Python 3 from python.org.
   No additional packages are needed.
3. Double-click `Start Update Server.command`.
   If Finder cannot launch it, open Terminal in the extracted kit folder and run:

   ```sh
   python3 "./Start Update Server.command"
   ```

   Wait for `Serving http://127.0.0.1:49372/` and keep Terminal open.
   If the port is busy, stop the previous test server and retry on the same port.
4. Open the copied test app from its folder **after** the server starts.
   Skip initial setup if prompted.
   If the offer does not appear, choose **RedenCut → Check for Updates…**.
   Choose **Update Now** and wait for **Restart to update**.
   Terminal should show requests for `latest-mac.yml` and `RedenCut-0.0.2-arm64.zip`.

## Check each path from a fresh 0.0.1 copy

- **Restart:** Click **Restart to update**.
  The 0.0.2 editor should come to the foreground automatically without clicking the Dock icon.
- **Ordinary Quit:** Once ready, use **RedenCut → Quit RedenCut** or Command-Q instead of Restart.
  The app should stay closed while the copy updates.
  Wait until Finder’s Get Info shows 0.0.2 and confirm it stays closed for at least 15 seconds, then open the copy manually.

Check the version in **About RedenCut** after each launch.
To test cancellation, make a disposable edit before leaving, choose Cancel, confirm the edit and ready action remain, then repeat and discard only that test edit.
Before the second path, quit the updated test copy, remove only that test app and copy 0.0.1 from the DMG again.
Keep the server running or restart it before reopening the test copy.
When finished, press Control-C in the server Terminal and remove the test copy and kit.

# LANE Boys RC light controller Mk4 simulator

Run the original firmware on simulated Mk4/Mk4P or Mk4S hardware and interact with the controller in your web browser.


## Install uv

### Windows

Run this in PowerShell. If WinGet is unavailable, use the PowerShell installer
in the [official uv installation guide](https://docs.astral.sh/uv/getting-started/installation/).

```powershell
winget install --id=astral-sh.uv -e
```

### macOS

If you have Homebrew, run this in Terminal.

```sh
brew install uv
```

You can also use the standalone installer shown below.

### Linux

Run the standalone installer in a terminal.

```sh
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Open a new terminal after installation and run `uv --version` to check that uv
is available.

## Run the simulator

1. Clone or download this repository. If you download an archive, extract it.
2. Open a terminal in the repository directory containing `pyproject.toml` and
   run the following command.

   ```sh
   uv run mk4
   ```

   On the first run, uv sets up the project environment and installs its
   dependencies. It can download a compatible Python if needed (Python 3.10
   or later).
3. The simulator starts with the included `firmware.bin` and opens
   <http://127.0.0.1:8080/> in your browser. Open that address manually if the
   browser does not launch.

In the browser, click **Load firmware** and select a raw binary (`.bin`) or
Intel HEX (`.hex`) file to switch images.

Click an empty area of the LED outputs panel to load a background
image, for example a top-down view of the vehicle you are building.

Click on an LED to modify its shape, size or color. Drag LEDs to change their
position.

To hide an LED, click it and check **Hide LED** in its settings. To show all
hidden LEDs again, click an empty area of the LED outputs panel and select
**Unhide all LEDs** in **Panel settings**.

Save a layout (background image and LED settings) to load it at a later time.

Use the hardware selector in the header to switch between **Mk4/Mk4P** and
**Mk4S**. Switching hardware resets the simulation with the currently loaded
firmware. The browser remembers the selection.

**Reset** restarts the simulation with the currently loaded firmware and hardware.

Restarting the server loads the default light controller firmware again.

Press Ctrl+C in the terminal to stop the server.

## Command-line options

Pass options after `mk4`. For example, to start with a custom firmware image on
port 8081, run the following command.

```sh
uv run mk4 --firmware "my-firmware.hex" --port 8081
```

| Option | Effect |
| --- | --- |
| `--firmware PATH` | Load a raw binary or Intel HEX file at startup. By default, the simulator looks for `firmware.bin` and then `firmware.hex` in each directory it searches, starting with the current directory and its parent. |
| `--hardware mk4\|mk4p\|mk4s` | Select startup hardware (case-insensitive). `mk4` and `mk4p` both select Mk4/Mk4P. When the browser opens, it saves the explicit selection for future launches. With no saved selection or option, the simulator defaults to Mk4/Mk4P. |
| `--host HOST` | Set the address the web server listens on. The default is `127.0.0.1` (local access only). |
| `--port PORT` | Set the web server port. The default is `8080`. |
| `--ram-seed N` | Use an integer seed for reproducible power-on RAM contents. The firmware uses those contents to seed its random number generator. The default is a random seed. |
| `--no-browser` | Start the server without automatically opening a browser. Open the simulator URL manually. |
| `-v`, `--verbose` | Enable debug logging in the terminal. |
| `-h`, `--help` | Show command-line help and exit. |

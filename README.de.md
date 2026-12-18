# Simulator für den LANE Boys RC Light Controller Mk4

Führen Sie die Originalfirmware auf simulierter Mk4/Mk4P- oder Mk4S-Hardware aus und bedienen Sie den Light Controller im Webbrowser.

![Screenshot des RC Light Controller Simulators](screenshot.png)

## uv installieren

`uv` ist ein besonders schnelles Werkzeug zur Verwaltung von Python-Paketen und -Projekten. Der Light Controller Simulator ist in Python geschrieben und lässt sich am einfachsten mit `uv` starten.

Folgen Sie der [offiziellen Installationsanleitung für uv](https://docs.astral.sh/uv/getting-started/installation/).

Öffnen Sie nach der Installation ein neues Terminal und prüfen Sie mit `uv --version`, ob uv verfügbar ist.

## Simulator starten

1. Klonen Sie dieses Repository oder laden Sie es herunter. Wenn Sie ein Archiv herunterladen, entpacken Sie es.

2. Öffnen Sie ein Terminal im Verzeichnis des Repositorys, das die Datei `pyproject.toml` enthält, und führen Sie den folgenden Befehl aus.

   ```sh
   uv run mk4
   ```

   Beim ersten Start richtet `uv` die Projektumgebung ein und installiert die Abhängigkeiten. Bei Bedarf kann `uv` eine kompatible Python-Version herunterladen (Python 3.10 oder neuer).

3. Der Simulator startet mit der mitgelieferten Datei `firmware.bin` und öffnet <http://127.0.0.1:8080/> in Ihrem Browser. Falls der Browser nicht startet, rufen Sie die Adresse manuell auf.

Klicken Sie im Browser auf **Firmware laden** und wählen Sie eine Binärdatei im Rohformat (`.bin`) oder eine Intel-HEX-Datei (`.hex`) aus. Die HEX-Datei kann man mit der gewünschten Konfiuuration im [Configurator](https://laneboysrc.github.io/rc-light-controller/) erzeugen.

Der [Configurator](https://laneboysrc.github.io/rc-light-controller/) kann auch direkt aus dem Simulator heraus gestartet werden. Dann ist im Configutator eine neue Schaltfläche `Send to simulator` sichtbar mit der die aktuelle Konfiguration direkt geladen und gestartet werden kann.

Klicken Sie auf eine freie Stelle im Panel für die LED-Ausgänge, um ein Hintergrundbild zu laden, zum Beispiel eine Draufsicht auf das Fahrzeug, das Sie gerade bauen.

Klicken Sie auf eine LED, um ihre Form, Größe oder Farbe zu ändern. Ziehen Sie LEDs an die gewünschte Position. Um eine weitere LED am selben Ausgang hinzuzufügen, klicken Sie mit der rechten Maustaste auf die LED und wählen Sie **Klonen**. Aussehen und Position lassen sich für jede LED einzeln festlegen.

Aktivieren Sie in den Einstellungen einer LED die Option **LED ausblenden**. Sind einem Ausgang mehrere LEDs zugeordnet, wird die ausgewählte LED entfernt. Ist sie die einzige LED an diesem Ausgang, wird sie ausgeblendet. Um ausgeblendete LEDs wieder anzuzeigen, klicken Sie auf eine freie Stelle im Panel für die LED-Ausgänge und wählen Sie in den **Panel-Einstellungen** die Option **Alle LEDs einblenden**.

Speichern Sie das Layout, um das Hintergrundbild sowie die Positionen und Einstellungen aller LEDs einschließlich der geklonten LEDs zu exportieren. Der Browser merkt sich das zuletzt verwendete Layout auch für den nächsten Besuch.

Über die Hardwareauswahl in der Kopfzeile wechseln Sie zwischen **Mk4/Mk4P** und **Mk4S**. Bei einem Wechsel startet die Simulation mit der aktuell geladenen Firmware neu. Der Browser merkt sich die Hardwareauswahl.

Mit **Zurücksetzen** starten Sie die Simulation mit der aktuell geladenen Firmware und der ausgewählten Hardware neu.

Beim Neustart des Servers wird wieder die Standardfirmware des Light Controllers geladen.

Drücken Sie im Terminal Strg+C, um den Server zu beenden.

## Befehlszeilenoptionen

Geben Sie die Optionen nach `mk4` an. Mit dem folgenden Befehl starten Sie den Simulator beispielsweise mit einer eigenen Firmware auf Port 8081.

```sh
uv run mk4 --firmware "my-firmware.hex" --port 8081
```

| Option | Wirkung |
| --- | --- |
| `--firmware PATH` | Lädt beim Start eine Binärdatei im Rohformat oder eine Intel-HEX-Datei. Standardmäßig sucht der Simulator in jedem durchsuchten Verzeichnis zuerst nach `firmware.bin` und dann nach `firmware.hex`. Die Suche beginnt im aktuellen Verzeichnis und wird im übergeordneten Verzeichnis fortgesetzt. |
| `--hardware mk4\|mk4p\|mk4s` | Legt die Hardware für den Start fest. Groß- und Kleinschreibung spielen keine Rolle. Sowohl `mk4` als auch `mk4p` wählen Mk4/Mk4P aus. Beim Öffnen speichert der Browser die ausdrücklich getroffene Auswahl für künftige Starts. Ohne gespeicherte Auswahl und ohne diese Option verwendet der Simulator standardmäßig Mk4/Mk4P. |
| `--host HOST` | Legt die Adresse fest, unter der der Webserver Verbindungen annimmt. Die Voreinstellung ist `127.0.0.1` (nur lokaler Zugriff). |
| `--port PORT` | Legt den Port des Webservers fest. Die Voreinstellung ist `8080`. |
| `--ram-seed N` | Legt einen ganzzahligen Startwert fest, mit dem sich der RAM-Inhalt beim Einschalten reproduzieren lässt. Die Firmware verwendet diesen Inhalt zur Initialisierung ihres Zufallszahlengenerators. Standardmäßig wird der Startwert zufällig gewählt. |
| `--no-browser` | Startet den Server, ohne automatisch einen Browser zu öffnen. Rufen Sie die Adresse des Simulators manuell auf. |
| `-v`, `--verbose` | Aktiviert die Ausgabe von Debug-Meldungen im Terminal. |
| `-h`, `--help` | Zeigt die Befehlszeilenhilfe an und beendet das Programm. |

## Einschränkungen

* Der Simulator unterstützt keine Schreibzugriffe auf den Flash-Speicher über die IAP-Schnittstelle der Firmware. Daher werden Einstellungen des Light Controllers wie die Kanalumkehr oder die Begrenzung der Servowege nicht gespeichert.

* Ist die Firmware für den Slave-Ausgang konfiguriert, geht der Simulator immer davon aus, dass der Slave ein Mk4 oder Mk4P ist. Ein Mk4S lässt sich nicht als Slave simulieren. Sie können jedoch die LED-Ausgänge, die beim Mk4S fehlen, manuell ausblenden.

* Das Senden von UART-Daten und SPI-Übertragungen erfolgen im Simulator ohne Zeitverzögerung. Auf echter Hardware benötigen diese Übertragungen Zeit.

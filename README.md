# Claude Terminal Plugin

Ein schlankes MCP-Plugin ohne externe Abhängigkeiten, mit dem **Claude Desktop** direkt macOS-`zsh`-Befehle ausführen, Verzeichnisse auflisten und Systeminfos abfragen kann.

## Tools

- `terminal_run` – Führt beliebige `zsh -lc`-Befehle aus (mit `cwd`, Timeout und gekürzter Ausgabe)
- `terminal_list_dir` – Listet Dateien und Unterordner auf
- `terminal_system_info` – Zeigt macOS-Version, Architektur, Home-Verzeichnis und installierte CLI-Tools

## Tests

```bash
node --test server/index.test.mjs
```

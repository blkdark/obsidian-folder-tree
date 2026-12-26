# Obsidian Folder Tree Templates

Plugin para Obsidian que permite crear árboles de carpetas, archivos en blanco y copias de archivos existentes de tu vault al hacer **clic derecho** sobre cualquier carpeta en el explorador.

## Funciones

- **Menú contextual en carpetas**: haz clic derecho sobre una carpeta en la ventana de navegación de Obsidian y selecciona la plantilla en **Crear árbol de carpetas** (submenú directo o buscador modal).
- **Carpeta inicial configurable por plantilla**:
  - **Directo en la carpeta seleccionada (sin preguntar)**.
  - **Preguntar nombre (reemplazar carpeta raíz)**: pregunta el nombre antes de crear y reemplaza la primera carpeta raíz (si hay varias raíces, las envuelve dentro de ella).
  - **Preguntar nombre (crear carpeta inicial alrededor)**: crea una nueva carpeta con el nombre que escribas y coloca toda la plantilla dentro.
  - En el diálogo también tienes el botón **Crear directo aquí** por si esa vez quieres usar la plantilla sin carpeta inicial.
- **Archivos en blanco y copias del vault (cualquier extensión)**:
  - Crea archivos vacíos escribiendo el nombre con extensión (ej. `notas.md`, `tabla.xlsx`) o usando `archivo: nombre.ext`.
  - Copia archivos existentes de tu vault (`.md`, `.pdf`, `.docx`, `.xlsx`, `.png`, `.canvas`, etc.) con `[[ruta/al/archivo.ext]]` o `[[ruta/archivo.ext|nuevo-nombre.ext]]`.
  - Desde cada tarjeta de plantilla en Opciones tienes los botones **+ Archivo del vault** (buscador de archivos del vault) y **+ Archivo en blanco**.
- **Vista previa en vivo** con conteo de carpetas y archivos, además de avisos si falta un archivo de origen o hay nombres inválidos.
- **Seguro con archivos y carpetas existentes**: nunca sobrescribe nada; reutiliza carpetas y omite archivos que ya existan.

## Ejemplo de plantilla

```text
carpetaA
- carpetaB
         -carpetaE
         -notas.md
         -[[Plantillas/Guia.pdf]]
         -[[Plantillas/Clase.md|Clase 01.md]]
- archivo: resumen.txt
- carpetaC
```

Notas sobre la sintaxis:
- Puedes usar **espacios o tabulaciones** para anidar subcarpetas y archivos.
- El guion puede llevar o no espacio antes del nombre (`- carpetaB` o `-carpetaE`). También se admiten `*` y `+`.
- Si un nombre de carpeta termina en `/` (ej. `carpeta.md/`), siempre se trata como carpeta.
- Dentro del editor en Opciones, la tecla `Tab` inserta 2 espacios.

## Instalación y actualización con BRAT (Recomendado)

1. Instala el plugin **Obsidian42 - BRAT** desde los plugins de la comunidad en Obsidian.
2. Abre **Configuración → BRAT → Beta Plugin List → Add Beta plugin**.
3. Introduce la URL del repositorio:
   ```text
   https://github.com/blkdark/obsidian-folder-tree
   ```
4. Haz clic en **Add Plugin** y activa **Folder Tree Templates** en **Configuración → Plugins de la comunidad**.
5. Cada vez que se publique una nueva release en GitHub, BRAT podrá actualizar el plugin automáticamente (o pulsando **Check for updates to all beta plugins**).

> Si antes lo tenías instalado manualmente en `.obsidian/plugins/obsidian-folder-tree/`, puedes usar BRAT para gestionarlo y tu archivo `data.json` con tus plantillas se conservará.

## Instalación manual

1. Descarga `manifest.json`, `main.js` y `styles.css` desde la [última release](https://github.com/blkdark/obsidian-folder-tree/releases/latest).
2. Cópialos en:
   ```text
   <tu-boveda>/.obsidian/plugins/obsidian-folder-tree/
   ```
3. En Obsidian, ve a **Configuración → Plugins de la comunidad → Recargar** y activa **Folder Tree Templates**.

## Desarrollo y publicación de nuevas versiones

```bash
npm install
npm test      # Ejecuta las pruebas del parser
npm run build # Verifica TypeScript y genera main.js
npm run dev   # Compilación en modo observador (watch)
```

Para publicar una actualización compatible con BRAT (GitHub Actions genera la release y adjunta `main.js`, `manifest.json` y `styles.css` automáticamente):

1. Actualiza la versión (sin `v`) en `manifest.json`, `package.json` y agrega la entrada en `versions.json`.
2. Haz commit y push a `main`.
3. Crea y sube el tag exacto de la versión (por ejemplo `1.2.0`, sin prefijo `v`):
   ```bash
   git tag 1.2.0
   git push origin main --tags
   ```

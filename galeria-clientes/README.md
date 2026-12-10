# Rococó — Galería de clientes

Plataforma privada de **Rococó** para entregar fotos. El logo está en `public/assets/brand/` (si cambias el archivo `logo.png`, `logo-white.png` o `favicon.png`, se actualiza en toda la plataforma).

Tus clientes entran con un enlace (y contraseña si quieres), ven las fotos, marcan sus favoritas, te envían su selección y descargan **los archivos originales, byte por byte, sin ninguna pérdida de calidad**.

## Qué incluye

**Para tus clientes**
- Portada a pantalla completa con el nombre de la sesión, el cliente y la fecha
- Galería elegante que respeta el orden y las proporciones de cada foto
- Visor a pantalla completa (flechas del teclado, deslizar en el móvil)
- Favoritas con ♥ y botón **Enviar selección** con nombre y comentarios
- Descarga de una foto, de las favoritas o de toda la galería en un ZIP
- Funciona igual de bien en el celular

**Para ti (panel en `/admin`)**
- Crear galerías con contraseña opcional, fecha de caducidad y descargas activables
- Subir fotos arrastrándolas (barra de progreso, varias a la vez)
- Elegir la foto de portada, borrar fotos
- Ver visitas, descargas y qué fotos eligió el cliente
- Descargar la lista de nombres de las elegidas (`.txt`) para buscarlas en Lightroom, o el ZIP de las elegidas

### Sobre la calidad
Los originales se guardan tal cual se suben: no se recomprimen ni se redimensionan. Para que la galería cargue rápido, el sistema crea aparte unas copias pequeñas solo para mostrar. Al descargar, el cliente recibe el archivo original (se comprobó que el archivo descargado es idéntico al subido). Los ZIP se arman sin compresión para no tocar los archivos.

Admite JPG, PNG, TIFF, WebP, AVIF y GIF con vista previa. Otros formatos (RAW, HEIC, PSD…) se pueden subir y descargar, pero se muestran sin vista previa.

## Probarlo en tu computadora

Necesitas [Node.js 20 o más reciente](https://nodejs.org).

```bash
cd galeria-clientes
npm install
cp .env.example .env     # luego edita .env con tu contraseña y el nombre de tu estudio
npm start
```

Abre http://localhost:3000/admin

## Publicarlo en internet

La app guarda las fotos en disco, así que el servidor necesita **almacenamiento persistente** (si no, las fotos se borran al reiniciar). Opciones:

### Opción A — Railway (la más sencilla)
1. Sube este repositorio a GitHub y créate una cuenta en [railway.com](https://railway.com).
2. *New Project → Deploy from GitHub repo* y elige el repositorio. En *Settings → Root Directory* pon `galeria-clientes`.
3. En *Variables* agrega `ADMIN_PASSWORD`, `SESSION_SECRET`, `STUDIO_NAME` y `DATA_DIR=/data`.
4. Agrega un **Volume** montado en `/data` con el tamaño que necesites.
5. En *Settings → Networking* genera un dominio o conecta el tuyo (p. ej. `galeria.tuestudio.com`).

### Opción B — Un servidor propio (VPS), lo más barato con mucho espacio
En un VPS (Hetzner, DigitalOcean, Contabo…) con Docker:

```bash
docker build -t galeria .
docker run -d --name galeria --restart unless-stopped -p 3000:3000 \
  -v /srv/galeria:/data \
  -e ADMIN_PASSWORD='tu-clave' -e SESSION_SECRET="$(openssl rand -hex 32)" \
  -e STUDIO_NAME='Rococó' galeria
```

Para HTTPS con tu dominio, pon delante [Caddy](https://caddyserver.com) con un `Caddyfile` así:

```
galeria.tuestudio.com {
  reverse_proxy localhost:3000
  request_body {
    max_size 500MB
  }
}
```

### Copias de seguridad
Todo (fotos y base de datos) está en la carpeta `DATA_DIR`. Haz copia de esa carpeta con regularidad.

## Configuración

| Variable | Para qué sirve |
|---|---|
| `ADMIN_PASSWORD` | Contraseña de tu panel (obligatoria) |
| `SESSION_SECRET` | Texto largo aleatorio para firmar las sesiones (obligatoria) |
| `STUDIO_NAME` | Nombre de tu estudio que ven los clientes |
| `DATA_DIR` | Dónde se guardan fotos y datos (por defecto `./data`) |
| `MAX_UPLOAD_MB` | Tamaño máximo por foto (por defecto 300) |
| `PORT` | Puerto (por defecto 3000) |

## Seguridad
- Cada galería tiene un enlace aleatorio difícil de adivinar, y los buscadores no la indexan.
- Las contraseñas de galería se guardan cifradas (bcrypt); hay límite de intentos fallidos.
- Las fotos solo se sirven a quien abrió la galería con su contraseña.

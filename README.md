# Capto

Gestor de capturas de pantalla para Windows. Lo mejor de ShareX, sin sus 200 opciones.

**[Descargar el instalador para Windows](https://github.com/VictorAlonsoMarques/Capto/releases/latest)** (el instalador no está firmado: si SmartScreen avisa, «Más información» → «Ejecutar de todas formas»).

![Biblioteca de capturas](docs/biblioteca.png)

| Editor | Ocultar datos sensibles |
|---|---|
| ![Editor](docs/editor.png) | ![Datos ocultados](docs/ocultar.png) |

| Flujos | Ajustes |
|---|---|
| ![Flujos](docs/flows.png) | ![Ajustes](docs/settings.png) |

## Flujos

Un flujo es **qué capturar + qué hacer después**, con su atajo. Se gestionan en **Capto → Flujos**.

| Flujo de fábrica | Atajo | Qué hace |
|---|---|---|
| Capturar | `Impr Pant` | Región o ventana, con barra de acciones |
| Grabar | `Ctrl + Impr Pant` | Vídeo MP4 (vuelve a pulsarlo para detener) |
| Copiar texto | `Mayús + Impr Pant` | OCR de una zona al portapapeles |
| Captura para cliente | — | Región → oculta datos → embellece → copia |
| Pantalla completa | — | Con atajo, el monitor del ratón; con botón, eliges cuál → copia |
| Página entera | — | Baja sola por la página o ventana y la une en una imagen (Esc la termina antes) |
| Repetir última zona | — | La última región, sin elegirla |
| Cuentagotas | — | Copia el color de un píxel |

Si ShareX u otra app tiene cogida la tecla, Capto lo avisa.

## Al capturar

- **Arrastrar** = región · **Clic** = la ventana resaltada · **Enter** = pantalla entera · **Esc** = salir · **Clic derecho** = volver a empezar
- Flechas mueven la selección (Mayús = 10 px, Alt = cambia el tamaño)
- Barra de acciones: la acción del flujo (Enter / doble clic), **Copiar** (Ctrl+C), **Editar** (E), **Fijar** (P), **Texto** (T), **Ocultar y copiar** (R), **Página entera** (D), **Guardar como** (Ctrl+S)

Cada captura se guarda en `Imágenes\Capto\AAAA-MM\` y aparece en el historial.

## Lo que aporta frente a ShareX

- **Ocultar datos sensibles con un clic**: emails, IPs, MAC, GUID/tenant ID, contraseñas («Contraseña: …»), teléfonos, IBAN, tarjetas, DNI/NIE, tokens y API keys. Usa el OCR de Windows y tolera sus fallos típicos (O por 0, IDs partidos).
- **Historial con búsqueda por el texto de las capturas** (indexado con OCR en segundo plano, sin internet).
- **Edición no destructiva**: el original se guarda aparte y las anotaciones se pueden retocar siempre.
- **Embellecer**: fondo degradado, margen, esquinas y sombra para capturas presentables.
- **Fijar en pantalla** encima de todo (rueda = zoom, Ctrl+rueda = opacidad, doble clic = cerrar).
- Grabación en **MP4** de una región, con micro y/o sonido del PC, pausa y barra que no sale en el vídeo.

## Editor

Herramientas: seleccionar (V), flecha (A), línea (L), rectángulo (R), elipse (E), lápiz (P), resaltador (H), texto (T), etiqueta (K), globo (G), paso numerado (N), foco (F), lupa (M), pixelar (B), difuminar (U), recortar (C), cuentagotas (I). Colores con 1–8, Ctrl+D duplica, Ctrl+[ / ] cambia el orden, girar y voltear en la barra de propiedades.

Ctrl+V pega una imagen (o texto) dentro de la captura; también se pueden soltar archivos. Con la imagen elegida, **Al lado** y **Debajo** amplían el lienzo. Con Recortar: **Quitar bordes lisos** y **Ampliar lienzo**. Ctrl+O abre otra imagen.

## Línea de comandos

`Capto.exe --flow=<id>` (o los clásicos `--region | --record | --ocr | --color | --fullscreen | --history`) (útil para Stream Deck o accesos directos). Si Capto ya está abierto, lanza la acción en la instancia abierta.

## Desarrollo

```bash
npm start      # arrancar
npm run dist   # instalador en dist/
```

`CAPTO_DATA=<carpeta>` arranca con un perfil aislado (pruebas). El ayudante nativo (`native/helper.ps1`) es un PowerShell persistente que da la lista de ventanas y el OCR de Windows.

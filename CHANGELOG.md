# Cambios

## 1.6.0 — 2026-12-29

**Página entera**
- Flujo nuevo «Página entera»: clic en una ventana (o arrastrar solo la parte que se desplaza) y Capto baja sola hasta el final y lo une en una imagen.
- Cabeceras, menús laterales y botones flotantes fijos salen una sola vez; la barra de desplazamiento se quita.
- Esc o «Terminar» la para y guarda lo que lleve. Se puede empezar desde arriba del todo o desde donde se esté.
- También en la barra de acciones de cualquier captura (tecla D), en la ventana principal y en la bandeja.
- Leer texto y ocultar datos funcionan en imágenes muy largas: se leen por trozos.

**Imágenes en el editor**
- Pegar (Ctrl+V) o soltar imágenes de fuera: se mueven, cambian de tamaño y se pueden poner al lado o debajo, ampliando el lienzo.
- «Insertar imagen»: la copiada, un archivo o una captura reciente (tal y como quedó, con lo tapado tapado).
- Pixelar, difuminar, lupa y «Ocultar datos» actúan también sobre las imágenes pegadas.
- Pegar texto crea una etiqueta.

**Ideas de Greenshot**
- Abrir en el editor una imagen copiada o un archivo (bandeja, ventana principal y Ctrl+O en el editor).
- Globo de texto (G), quitar bordes lisos y ampliar el lienzo (con la herramienta Recortar).

**Arreglos**
- Con programas que ponen una capa invisible a pantalla completa (Isla, superposiciones), el clic elegía siempre la pantalla entera en vez de la ventana.

## 1.5.0 — 2026-12-22

**Elegir pantalla**
- Con varias pantallas, «Pantalla entera» enseña una tarjeta con número en cada monitor y se elige con clic, con su número o con Enter. Antes se grababa, sin avisar, el monitor donde estuviera el ratón.
- El botón «Pantalla» de Capto y el de la bandeja también dejan elegir. Con atajo sigue siendo inmediato: la pantalla del ratón.
- Enter actúa en la pantalla donde está el ratón, no en la primera que se abrió.
- Si Windows no identifica los monitores, Capto los reconoce comparando la imagen. Nunca coge «el primero» sin avisar.
- «La última» zona vuelve a preguntar si ese monitor ya no está.

**Que no se pierda nada**
- Si no se puede escribir en la carpeta elegida (permisos, red, protección contra ransomware, unidad desconectada), la captura se guarda en otra y se avisa de dónde.
- Las grabaciones cortas ya no salen vacías: al detener se espera a que el codificador dé los primeros datos.
- Un fallo de la miniatura ya no impide guardar la captura.
- Historial y ajustes con copia de seguridad: si el archivo se daña, se recupera.
- El editor no se cierra en silencio si no ha podido guardar.
- Al elegir una carpeta se comprueba que se puede escribir en ella.

**Privacidad**
- Si «Ocultar datos» falla, la imagen sin tapar ya no se copia ni se fija.

**Grabaciones y carpetas**
- «Preguntar en qué carpeta guardar» también está en el flujo Grabar. Al activarla sin carpetas de confianza, pide la primera.
- En la pregunta se puede añadir una carpeta nueva.
- Botón para que los vídeos vuelvan a la carpeta de las capturas.

**Estabilidad**
- Las ventanas internas que no cargan al iniciar Windows se vuelven a crear, en vez de bloquear Capto hasta reiniciarlo.
- Leer texto ya no hace esperar a las capturas, y el ayudante se reinicia solo si se cuelga.
- Las capturas al 150 % miden exactamente lo que el monitor (sobraban 2 líneas).

## 1.4.0 — 2026-11-13

**Carpetas**
- Carpeta de vídeos por separado de la de capturas (Ajustes → Archivos).
- Nuevo: «Preguntar dónde guardar al acabar de grabar» — una ventana te deja elegir entre tus carpetas de confianza (el vídeo ya está a salvo en su carpeta habitual; si eliges una, se mueve allí). Las carpetas de confianza se añaden y se quitan en Ajustes → Archivos; sin ninguna, no se pregunta nada.

**Diagnóstico** (Ajustes → Diagnóstico)
- Comprueba de un vistazo el ayudante de captura, la detección de ventanas, el OCR, si el equipo puede grabar en MP4, los atajos y las carpetas. Pensado para saber qué falla en un equipo distinto al tuyo. Se puede copiar el informe o abrir el registro.

**Que no falle en silencio**
- Si el ayudante de captura no puede arrancar (bloqueado por un antivirus, sin permisos…), Capto ya no se queda colgado: avisa, reintenta y usa el método de respaldo. Antes esto podía dejar los botones de captura sin responder.
- Las ventanas internas (capas, aviso, editor…) tienen ahora un tiempo límite: si una tarda demasiado en crearse, Capto usa un plan B en vez de quedarse esperando para siempre.
- Un vigilante detecta una captura atascada (20 s sin avanzar) y la libera con un aviso, en vez de dejar la app sin responder a un nuevo Impr Pant.
- Los errores ya no pueden cerrar Capto de golpe: quedan registrados para poder diagnosticarlos.

## 1.3.1 — 2026-11-12

- **Atajos con signos de puntuación** (p. ej. Ctrl+Mayús+>): ahora funcionan en teclados españoles. Electron asigna `>` a la tecla «.» de un teclado americano, así que el atajo se registraba en otra tecla y no respondía al pulsar «<». Estos atajos se registran ahora con Windows desde el ayudante, que resuelve la tecla con la disposición de teclado real.
- **Pasos numerados**: la numeración se calcula sola según el orden, así que al borrar uno los demás se reajustan. Si arrastras al crearlo, el círculo se queda y su cola se estira hasta el punto exacto que se señala (Mayús = ángulos de 45°); al seleccionarlo, el tirador de la punta permite estirarla, moverla o crearla después. La cola se mueve, gira, voltea y duplica con el círculo.
- **Color de la aplicación a medida**: además de los 8 colores, un selector con rueda que se aplica en vivo.
- **Modo claro/oscuro** con un botón (sol/luna) en la cabecera de la ventana principal; el editor lo sigue al instante, también al recargarse.

## 1.3.0 — 2026-11-12

**Mucha menos memoria** (Administrador de tareas: de ~335 MB + ~150 MB de PowerShell a ~20 MB en reposo)
- El ayudante nativo pasa de PowerShell a un programa compilado (`native/capto-helper.exe`, se compila con `node native/build-helper.js`): ~5 MB en reposo frente a 100–150 MB. El de PowerShell queda como respaldo.
- Las ventanas auxiliares ya no tienen un proceso cada una: se abren con window.open desde dos ventanas anfitrionas ocultas. Las capas de selección van en un proceso; aviso, procesado, cuenta atrás, grabador, fijadas, editor y ventana principal, en otro.
- Sin grabador precargado; el audio va dentro del proceso principal (ya no aparece «Audio Service»).
- Reposo: 45 s después del último uso, sin ventanas de Capto delante, se libera memoria de JavaScript y se devuelve a Windows la que no se usa.
- Las capas sueltan su lienzo de pantalla completa (y su memoria de GPU) al ocultarse.
- Nuevo ajuste «Ahorro de memoria»: sin aceleración gráfica (~55 MB menos), con botón para reiniciar.

**Más rápido**
- El editor y la ventana principal abren al instante (antes, cada una creaba un proceso nuevo y el antivirus lo retrasaba segundos).
- Comprobar si Recortes tiene Impr Pant se hace una vez al arrancar (lanzar reg.exe costaba ~1 s cada vez que se abría la ventana principal).
- Grabar: los identificadores de pantalla se guardan en memoria y la barra aparece al momento con «Preparando…».

## 1.2.0 — 2026-11-10

**Editor**
- Pestañas: con el editor abierto, cada captura nueva se añade como pestaña. Ctrl+W cierra, Ctrl+Tab cambia; los cambios sin guardar se guardan solos al cerrar.
- La barra de herramientas pasa arriba, en horizontal, debajo de las pestañas.
- **Guardar** (o **Enter**) guarda en la carpeta, copia al portapapeles y cierra la pestaña. Ctrl+S sigue guardando sin cerrar.
- «Ocultar datos» y «Embellecer» actúan al primer clic; la flecha de al lado abre las opciones.
- Botones con texto e iconos nuevos (Fijar, Guardar como…); la ventana recuerda su tamaño y posición.

**Avisos**
- Corregido: ningún botón del aviso respondía (Windows se comía el clic en ventanas no activables). Ahora funcionan y la miniatura se puede arrastrar.

**Bandeja**
- Un clic captura y doble clic abre Capto.
- Menú nuevo: iconos, atajos alineados, submenú «Recientes» con miniaturas y tema claro/oscuro.

**Sonidos**
- Biblioteca de sonidos: pirata (voz real, por defecto), peo (real, cambia cada vez), melodía, campana, obturador, moneda, burbuja, láser, suave, clic o ninguno; volumen y «Añadir el mío…» (WAV/MP3/OGG).
- Sonidos de OpenGameArt con licencia CC0 (ver res/sounds/LICENCIAS.txt).

## 1.1.0 — 2026-11-10

**Flujos**
- Nuevo: flujos al estilo ShareX pero sencillos — qué capturar (región, pantalla, todas, última zona, vídeo, texto, color) + qué hacer después (ocultar datos, embellecer, copiar, copiar ruta, fijar, editor, carpeta, guardar como), con atajo, retardo y opción de saltarse la barra de acciones.
- Flujos de fábrica: Capturar, Captura para cliente (oculta datos + embellece + copia), Pantalla completa, Repetir última zona, Grabar, Copiar texto y Cuentagotas.
- El procesado automático usa el mismo motor que el editor: el resultado sigue siendo editable.

**Velocidad**
- Captura con GDI desde el ayudante nativo: ~70 ms por monitor frente a ~500 ms. La capa aparece en ~150 ms.
- El monitor bajo el ratón se muestra primero; el resto llega después.
- Arranque diferido: bandeja y atajos listos en ~0,2 s; lo demás se prepara en segundo plano.
- El grabador queda precargado: empieza al pulsar.

**Pantalla principal**
- Rediseño con secciones: Biblioteca (todo, imágenes, vídeos, favoritos), Flujos y Ajustes.
- Favoritos, tamaño de miniaturas, vista previa de vídeos al pasar el ratón, arrastrar capturas a otras apps.
- Se recuerda todo: sección, filtro, tamaño, posición de la ventana y preferencias del editor.

**Editor**
- Herramientas nuevas: etiqueta con fondo, foco, lupa, difuminar y cuentagotas.
- Propiedades: color personalizado, tamaño 1–10, opacidad, relleno, línea discontinua y flecha de doble punta.
- Girar y voltear (las anotaciones se recolocan), duplicar (Ctrl+D), orden de capas (Ctrl+[ / Ctrl+]).
- Embellecer con 11 fondos, margen, esquinas y sombra.

**Grabación**
- «Al pulsar Grabar»: elegir zona, pantalla entera o última zona.
- Cuenta atrás opcional, 30/60 fps y calidad normal/alta/máxima.
- Corregido: vídeos vacíos en monitores con escalado (la pista anunciaba 1082 líneas y llegaban 1080) y con la pantalla quieta.

**Datos sensibles**
- Niveles de rigor: básico, normal, estricto y a medida, con 10 categorías.
- Forma de tapar: pixelar, difuminar o bloque opaco.

**Aspecto**
- Tema claro/oscuro/sistema y 8 colores de acento.
- Animaciones: oscurecido suave, resaltado que se desliza entre ventanas, barra con muelle, botones con onda, tarjetas que entran escalonadas.
- Avisos rediseñados: barra de tiempo, pausa al pasar el ratón, posición y duración configurables, miniatura arrastrable.
- Sonidos de obturador y de inicio/fin de grabación (desactivables).

## 1.0.0 — 2026-11-10

Primera versión.

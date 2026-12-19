# Zona Cero AR

Laser tag de realidad aumentada en el navegador del móvil, de 2 a 8 jugadores. Crea una partida, pasa el código de 4 letras y elegid modo: todos contra todos o por equipos. Con más de 2 jugadores el juego reconoce a cada uno por los colores de su ropa.

## Seguridad

- Web 100 % estática: no tiene servidor propio, ni base de datos, ni claves de API, ni contraseñas.
- Todas las librerías y fuentes están copiadas en este repositorio (`vendor/`, `fonts/`). No se carga código de otras webs.
- Una política de seguridad de contenido (CSP) solo deja ejecutar los scripts de esta web y conectarse a: los pesos del modelo de detección (storage.googleapis.com) y dos servidores MQTT públicos que reenvían los mensajes del juego (broker.hivemq.com y broker.emqx.io), siempre por WebSocket cifrado.
- La imagen de la cámara se procesa en el propio móvil y nunca se envía a ningún sitio. Entre los jugadores solo viajan el nombre, el equipo, la vida, las bajas, los impactos y una "huella de color" de la ropa (32 números; nunca una imagen). Esos servidores son públicos: cualquiera que conozca el código de una partida podría ver esos mensajes, así que no se envía nada privado.
- Los mensajes que llegan del rival se validan antes de usarse.

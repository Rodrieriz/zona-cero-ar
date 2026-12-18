# Zona Cero AR

Laser tag de realidad aumentada en el navegador del móvil. Abre la web, crea una partida, pasa el código de 4 letras a tu rival y apuntaos con la cámara.

## Seguridad

- Web 100 % estática: no tiene servidor propio, ni base de datos, ni claves de API, ni contraseñas.
- Todas las librerías y fuentes están copiadas en este repositorio (`vendor/`, `fonts/`). No se carga código de otras webs.
- Una política de seguridad de contenido (CSP) solo deja ejecutar los scripts de esta web y conectarse a dos sitios: los pesos del modelo de detección (storage.googleapis.com) y el servidor de emparejamiento de PeerJS (0.peerjs.com).
- La imagen de la cámara se procesa en el propio móvil y nunca se envía a ningún sitio. Entre los dos jugadores solo viajan el nombre, los impactos y la vida.
- Los mensajes que llegan del rival se validan antes de usarse.

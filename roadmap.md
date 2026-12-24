# Tareas
- [x] Confirmar que main contiene las migraciones y la nueva función de radares.
- [x] Aplicar en orden la tabla official_radars y su actualización cada 6 horas.
- [x] Limitar refresh-official-radars al servicio interno, redesplegarla y comprobar el acceso.
- [x] Eliminar fetch-official-radars, ya retirada del código.
- [x] Confirmar los permisos de lectura pública y la autenticación gestionada del cron.
- [x] Completar la primera carga de radares: la función pide ahora el país en cuadros de 2° en paralelo, con maps.mail.ru y overpass.openstreetmap.fr. Ejecutada con sesión: 3350 radares guardados, 0 cuadros fallidos, en 63 segundos. Lectura pública verificada.
- [x] Sincronizar con main (832e14a): refresh-official-radars acepta también la service role key como autenticación del cron, además del secreto gestionado. Desplegada y comprobada: 401 sin sesión y con token falso, 200 con la sesión del cron (3351 radares, 0 cuadros fallidos).

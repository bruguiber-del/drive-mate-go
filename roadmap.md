# Tareas
- [x] Confirmar que main contiene las migraciones y la nueva función de radares.
- [x] Aplicar en orden la tabla official_radars y su actualización cada 6 horas.
- [x] Limitar refresh-official-radars al servicio interno, redesplegarla y comprobar el acceso.
- [x] Eliminar fetch-official-radars, ya retirada del código.
- [x] Confirmar los permisos de lectura pública y la autenticación gestionada del cron.
- [ ] Completar la primera carga de radares: los espejos oficiales responden 406/429 o cortan la consulta de toda España (504). La función se ha reescrito para pedir el país en cuadros de 2° en paralelo, con maps.mail.ru y overpass.openstreetmap.fr como espejos que sí responden, y redeployada. Pendiente de confirmar el número de filas guardadas.

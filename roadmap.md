# Tareas
- [x] Confirmar que main contiene las migraciones y la nueva función de radares.
- [x] Aplicar en orden la tabla official_radars y su actualización cada 6 horas.
- [x] Limitar refresh-official-radars al servicio interno, redesplegarla y comprobar el acceso.
- [x] Eliminar fetch-official-radars, ya retirada del código.
- [x] Confirmar los permisos de lectura pública y la autenticación gestionada del cron.
- [ ] Completar la primera carga de radares: bloqueada por respuestas 406/429 y tiempos de espera de Overpass. La ejecución autenticada terminó con HTTP 504 a los 150 segundos; se verificaron 0 filas. El cron gestionado sigue activo cada 6 horas.

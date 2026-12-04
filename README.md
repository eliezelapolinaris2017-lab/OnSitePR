# OnSitePR · Taller

Prototipo para talleres de mecánica general y hojalatería y pintura. Incluye recepción, seguimiento y cotización por orden.

## Abrir en local

Desde esta carpeta ejecuta `python3 -m http.server 8000` y abre http://localhost:8000.

Selecciona el modo del taller en el encabezado. En el modo Ambos, selecciona el tipo de servicio al crear cada orden. Cada partida admite cantidad u horas y precio unitario en dólares. Puedes registrar la autorización como un estado de la orden.

Desde una orden con partidas guardadas puedes imprimir la cotización, guardarla como PDF desde el diálogo de impresión o abrir un borrador en WhatsApp. El listado permite combinar la búsqueda con el filtro de estados.

El expediente integra detalles técnicos, partidas por categoría, entrega estimada, fotos y pagos registrados. El balance se calcula restando los pagos del total de la cotización. Los pagos se anotan manualmente.

Los datos y las fotos se guardan en el navegador. Usa datos de prueba. La integración futura con Supabase deberá incorporar inicio de sesión y aislamiento de datos por taller. El acceso al almacenamiento está en `storage.js`.

En **Configuración** puedes registrar el perfil comercial, seleccionar el tipo de taller, ajustar el estado inicial, definir tarifas por hora y habilitar métodos de pago. El prefijo de cotización se aplica a las órdenes nuevas. El perfil y la nota para el cliente se toman de la configuración vigente al compartir o imprimir.

Cada módulo activo abre en una pestaña del navegador. Las pestañas reciben cambios guardados en el mismo navegador. Configuración permite cambiar los colores del encabezado, las tarjetas y el panel de módulos, además del fondo JPG.

El **Libro digital de vehículos** reúne los movimientos registrados en las órdenes. Desde **Entrada y salida** se completan el número de serie/VIN, los datos del dueño, la condición del vehículo y la labor realizada. El libro filtra por fecha o búsqueda y permite imprimir la selección. Las órdenes anteriores sin movimientos registrados se identifican por separado. El libro usa la hora de Puerto Rico y permanece en el almacenamiento local del navegador.

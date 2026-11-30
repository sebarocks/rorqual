/**
 * Fixture del corte 2: una superficie de pedido que usa los trece componentes del catálogo.
 *
 * Los mensajes son de la especificación v1.0 tal cual. La prueba de Deno los aplica al store real,
 * así que el fixture no puede desviarse del contrato sin romper la suite. El cliente lo usa como
 * transcripción de ejemplo mientras el corte 3 no trae superficies de verdad desde el agente.
 */

export const SURFACE_ID = "s-order"

/** `createSurface` con componentes y data model en el mismo mensaje (v1.0). */
export const fixtureMessages = Object.freeze([
  {
    version: "1.0",
    createSurface: {
      surfaceId: SURFACE_ID,
      catalogId: "rorqual.dev:a2ui-kit@1",
      sendDataModel: true,
      dataModel: {
        order: {
          id: "A-42",
          customer: "Acme Studio",
          total: 680,
          status: "En preparación",
          reason: "",
          quickReason: "cambio",
          notify: true,
          refund: 100,
          items: [
            { name: "Soporte anual", price: 480 },
            { name: "Horas extra", price: 200 },
          ],
        },
      },
      components: [
        { id: "root", component: "Card", child: "body" },
        {
          id: "body",
          component: "Column",
          children: [
            "header",
            "meta",
            "totals",
            "divider-1",
            "form",
            "divider-2",
            "items-title",
            "items",
            "divider-3",
            "actions",
            "note",
          ],
        },
        {
          id: "header",
          component: "Row",
          children: ["title", "status"],
          justify: "spaceBetween",
          align: "center",
        },
        {
          id: "title",
          component: "Text",
          text: { "@call": "formatString", args: { value: "Pedido ${/order/id}" } },
          variant: "heading",
        },
        { id: "status", component: "Badge", text: { "@path": "/order/status" }, tone: "warning" },
        {
          id: "meta",
          component: "Text",
          text: "Entrega estimada el 12 de junio · 25 artículos revisados",
          variant: "muted",
        },
        {
          id: "totals",
          component: "KeyValue",
          rows: [
            { label: "Cliente", value: { "@path": "/order/customer" } },
            {
              label: "Total",
              value: {
                "@call": "formatCurrency",
                args: { value: { "@path": "/order/total" }, currency: "EUR" },
              },
            },
          ],
        },
        { id: "divider-1", component: "Divider" },
        {
          id: "form",
          component: "Column",
          children: ["reason", "quick", "notify", "refund"],
        },
        {
          id: "reason",
          component: "TextField",
          label: "Motivo de la cancelación",
          value: { "@path": "/order/reason" },
          placeholder: "Cuéntanos qué pasó",
          variant: "longText",
          "@checks": [
            {
              condition: { "@call": "required", args: { value: { "@path": "/order/reason" } } },
              message: "Escribe un motivo antes de cancelar.",
            },
          ],
        },
        {
          id: "quick",
          component: "Select",
          label: "Motivo rápido",
          options: [
            { label: "Cambié de idea", value: "cambio" },
            { label: "Tardó demasiado", value: "retraso" },
            { label: "Encontré otra opción", value: "alternativa" },
          ],
          value: { "@path": "/order/quickReason" },
        },
        {
          id: "notify",
          component: "CheckBox",
          label: "Avisar al cliente por correo",
          value: { "@path": "/order/notify" },
        },
        {
          id: "refund",
          component: "Slider",
          label: "Reembolso",
          min: 0,
          max: 100,
          steps: 5,
          value: { "@path": "/order/refund" },
        },
        { id: "divider-2", component: "Divider" },
        { id: "items-title", component: "Text", text: "Artículos", variant: "caption" },
        {
          id: "items",
          component: "List",
          children: { path: "/order/items", componentId: "item" },
          direction: "vertical",
        },
        {
          id: "item",
          component: "Row",
          children: ["item-index", "item-name", "item-price"],
          justify: "spaceBetween",
          align: "center",
        },
        {
          id: "item-index",
          component: "Text",
          text: { "@call": "formatString", args: { value: "${@index(offset: 1)}." } },
          variant: "muted",
        },
        { id: "item-name", component: "Text", text: { "@path": "name" }, weight: 1 },
        {
          id: "item-price",
          component: "Text",
          text: {
            "@call": "formatCurrency",
            args: { value: { "@path": "price" }, currency: "EUR" },
          },
          variant: "muted",
        },
        { id: "divider-3", component: "Divider" },
        {
          id: "actions",
          component: "Row",
          children: ["keep", "cancel"],
          justify: "end",
          align: "center",
        },
        {
          id: "keep",
          component: "Button",
          child: "keep-label",
          variant: "borderless",
          action: { event: { name: "order.keep", userMessage: "Conservar el pedido" } },
        },
        { id: "keep-label", component: "Text", text: "Conservar" },
        {
          id: "cancel",
          component: "Button",
          child: "cancel-label",
          variant: "danger",
          action: {
            event: {
              name: "order.cancel",
              userMessage: {
                "@call": "formatString",
                args: { value: "Cancelar el pedido ${/order/id}" },
              },
              context: {
                orderId: { "@path": "/order/id" },
                refund: { "@path": "/order/refund" },
              },
            },
          },
        },
        { id: "cancel-label", component: "Text", text: "Cancelar pedido" },
        {
          id: "note",
          component: "Text",
          text: "Al cancelar se libera el pago retenido.",
          variant: "caption",
        },
      ],
    },
  },
])

/**
 * Mensajes de una actualización del agente: un `updateDataModel` y un `updateComponents` que
 * reemplazan el badge y la nota por id. Ninguno de los dos remonta la superficie.
 *
 * @param {number} [step]
 * @returns {readonly unknown[]}
 */
export function agentUpdateMessages(step = 1) {
  const odd = step % 2 === 1
  return [
    {
      version: "1.0",
      updateDataModel: {
        surfaceId: SURFACE_ID,
        path: "/order/status",
        value: odd ? "En revisión" : "En preparación",
      },
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: SURFACE_ID,
        components: [
          {
            id: "status",
            component: "Badge",
            text: { "@path": "/order/status" },
            tone: odd ? "accent" : "warning",
          },
          {
            id: "note",
            component: "Text",
            text: odd
              ? "El pedido está retenido en revisión."
              : "Al cancelar se libera el pago retenido.",
            variant: "caption",
          },
        ],
      },
    },
  ]
}

/**
 * Lote inválido para comprobar el rechazo: un tipo que el catálogo no declara. El error esperado es
 * `VALIDATION_FAILED` con el path del componente.
 */
export const invalidMessages = Object.freeze([
  {
    version: "1.0",
    createSurface: {
      surfaceId: "s-bad",
      catalogId: "rorqual.dev:a2ui-kit@1",
      components: [
        { id: "root", component: "Card", child: "body" },
        { id: "body", component: "Column", children: ["title", "boton"] },
        { id: "title", component: "Text", text: "Superficie de prueba" },
        { id: "boton", component: "Boton", text: "No existe en el catálogo" },
      ],
      dataModel: {},
    },
  },
])

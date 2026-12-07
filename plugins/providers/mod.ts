/**
 * `@rorqual/providers`: proveedores de primera parte y despliegue de proveedores de los hosts
 * (D313).
 *
 * Un solo paquete con un subpath por proveedor (`./openai`, `./openrouter`, `./anthropic`,
 * `./google`) reemplaza los cuatro paquetes `llm-*` de D266: el catálogo, los dialectos y los
 * conectores se publican juntos porque siempre viajan juntos. La raíz exporta lo que el arnés
 * necesita para montar el despliegue y la auditoría del transporte; el consumidor de librería
 * importa el subpath del proveedor que use.
 *
 * `./openrouter` reutiliza `./openai`: sus dialectos y su sobre de chat no se duplican.
 */
export * from "./audit.ts"
export * from "./deployment.ts"

// Funções que rodam ao anonimizar um cliente (LGPD). Ficam neste módulo, sem migrações, para que quem só
// registra uma função (ex.: o módulo de manutenção) não carregue o cadastro de clientes antes da hora.
export const anonymizeHooks = [];

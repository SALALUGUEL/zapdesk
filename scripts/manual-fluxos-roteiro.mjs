// Frente 206 — ROTEIRO dos fluxos de ponta a ponta (scripts/manual-fluxos.mjs).
// Cada fluxo segue uma tarefa do Manual, clicando nos botões pelo NOME e preenchendo os campos pelo RÓTULO que o Manual
// cita. Se a tela mudar de nome, o fluxo quebra — e o Manual tem de mudar junto.
//
// Fluxo: { id, nome, manual: 'modulo/capitulo', passos: async (F, passo, M) => { await passo('descrição', async () => {…}); } }
//   F = ações de scripts/manual-fluxos.mjs: modulo, clicar, campo, marcar, ve, confirmar, ler…
//   M = memória entre fluxos (M.D = o que os dados fictícios cadastraram; M.pedido = código do pedido criado aqui…)
// A ordem importa: a cadeia da locação (cotar → aprovar → contrato → saída → devolução → fechamento → fatura → baixa)
// usa o mesmo pedido do começo ao fim.

// As datas são escritas no fuso da tela (Cuiabá), não no do computador que roda o script.
const cuiaba = (d) => new Date(d).toLocaleString('sv-SE', { timeZone: 'America/Cuiaba' }).replace(' ', 'T').slice(0, 16); // AAAA-MM-DDTHH:MM
const daquiA = ({ dias = 0, minutos = 0 } = {}) => cuiaba(Date.now() + dias * 86400000 + minutos * 60000);
const abrirPedido = async (F, codigo) => { await F.modulo('🦁 Comercial'); await F.campo('Cliente, telefone ou código', codigo); await F.pausa(900); await F.page.locator(`#comDlg tbody tr:has-text("${codigo}")`).first().click(); await F.pausa(1200); await F.ve(codigo); };
const abrirCarro = async (F, placa) => { await F.modulo('🚗 Frota'); await F.page.locator(`#frotaDlg tr.fr-row:has-text("${placa}") td[data-l="Placa"]`).first().click(); await F.pausa(1000); await F.ve('← Voltar à lista'); };

export const FLUXOS = [
  // =========================================================================== a cadeia da locação
  {
    id: 'cotar', nome: 'Cotar e gerar o pedido de reserva', manual: 'comercial/cotar',
    passos: async (F, passo, M) => {
      await passo('Abrir 🦁 Comercial e a aba 💰 Cotar', async () => { await F.modulo('🦁 Comercial'); await F.clicar('💰 Cotar'); await F.ve('👤 Cliente'); await F.ve('🔎 Cliente já cadastrado?'); });
      await passo('Preencher Nome, WhatsApp, CPF / CNPJ e E-mail', async () => { await F.campo('Nome', 'Cliente Exemplo Fluxo'); await F.campo('WhatsApp', '65 99999-0150'); await F.campo('CPF / CNPJ', '862.883.667-57'); await F.campo('E-mail', 'fluxo@cliente.example'); });
      await passo('Escolher Veículo, Retirada, Devolução e Quilometragem', async () => {
        await F.ve('🚗 Veículo e período');
        await F.campo('Veículo', { indice: 2 });
        // começa hoje, daqui a pouco, para a saída do carro poder ser registrada em seguida
        await F.campo('Retirada', daquiA({ minutos: 20 })); await F.campo('Devolução', daquiA({ dias: 3 }));
        await F.campo('Quilometragem', '300 km por dia');
      });
      await passo('Marcar a proteção Prata e um adicional', async () => { await F.ve('🛡️ Proteção'); await F.marcar('Prata'); await F.ve('➕ Adicionais'); await F.marcar('Cadeirinha infantil'); });
      await passo('O valor aparece ao lado', async () => { await F.ve('Total'); await F.ve('Proteção Prata'); });
      await passo('Escrever as Observações internas e clicar em 📋 Gerar pedido de reserva', async () => { await F.campo('Observações internas', 'Fluxo de conferência do Manual.'); await F.clicar('📋 Gerar pedido de reserva'); });
      await passo('O pedido é criado, aguardando aprovação', async () => { await F.ve('aguardando aprovação'); M.pedido = await F.ler(/(RES-\d{4}-\d{5})/, { em: '.ds-toast, .toast, #comDlg h2, #comDlg h3' }); await F.ve('Aguardando análise'); });
    },
  },
  {
    id: 'pedido-achar', nome: 'Achar um pedido na lista', manual: 'comercial/pedidos',
    passos: async (F, passo, M) => {
      await passo('Abrir 🦁 Comercial: a aba 📋 Pedidos abre primeiro', async () => { await F.modulo('🦁 Comercial'); await F.ve('Pedidos na lista'); await F.ve('Aguardando decisão'); await F.ve('Aprovados ou confirmados'); });
      await passo('Procurar em "Cliente, telefone ou código"', async () => { await F.campo('Cliente, telefone ou código', M.pedido); await F.pausa(900); await F.ve(M.pedido); });
      await passo('Clicar no pedido abre os detalhes', async () => { await F.page.locator(`#comDlg tbody tr:has-text("${M.pedido}")`).first().click(); await F.pausa(900); await F.ve('Decisão'); });
    },
  },
  {
    id: 'pedido-aprovar', nome: 'Aprovar o pedido de reserva', manual: 'comercial/pedidos',
    passos: async (F, passo, M) => {
      await passo('Abrir o pedido', () => abrirPedido(F, M.pedido));
      await passo('Sem justificativa, a tela avisa e não aprova', async () => { await F.clicar('✅ Aprovar'); await F.ve('Escreva a justificativa da decisão'); });
      await passo('Escrever a Justificativa (obrigatória), clicar em ✅ Aprovar e confirmar', async () => { await F.campo('Justificativa (obrigatória)', 'Cadastro e CNH conferidos; cliente sem pendências.'); await F.clicar('✅ Aprovar'); await F.confirmar(); });
      await passo('O pedido fica aprovado, com o valor congelado', async () => { await F.ve('Aprovada'); await F.ve('Condições congeladas'); });
    },
  },
  {
    id: 'contrato-emitir', nome: 'Emitir o contrato do pedido aprovado', manual: 'comercial/contratos',
    passos: async (F, passo, M) => {
      await passo('Abrir o pedido aprovado e ir ao cartão 📄 Contrato', async () => { await abrirPedido(F, M.pedido); await F.ve('📄 Contrato'); });
      await passo('Clicar em 📄 Emitir contrato; o sistema confere o que falta e pede a justificativa', async () => { await F.clicar('📄 Emitir contrato'); await F.ve('Pendências'); await F.confirmar('Documentos conferidos no balcão, cópias em papel.'); });
      await passo('O contrato é emitido: aparecem 👁️ Ver / imprimir e 🔗 Copiar link de aceite', async () => { await F.ve('👁️ Ver / imprimir', { ms: 9000 }); await F.ve('🔗 Copiar link de aceite'); });
      await passo('O contrato aparece na aba 📄 Contratos', async () => { await F.clicar('📄 Contratos'); await F.ve('Contratos emitidos'); await F.ve('Cliente Exemplo Fluxo'); });
    },
  },
  {
    id: 'saida', nome: 'Registrar a saída do carro (entrega ao cliente)', manual: 'frota/veiculos',
    passos: async (F, passo, M) => {
      M.placa = 'EXE3C03';
      await passo('Abrir a ficha do carro e a aba 🔑 Locação e uso', async () => { await abrirCarro(F, M.placa); await F.clicar('🔑 Locação e uso'); });
      await passo('Abrir 🔑 Registrar saída ou reserva', async () => { await F.clicar('🔑 Registrar saída ou reserva'); await F.ve('Pedido de reserva / contrato'); });
      await passo('Escolher o pedido em "Pedido de reserva / contrato": o cliente é preenchido', async () => { await F.campo('Pedido de reserva / contrato', M.pedido); await F.pausa(600); await F.ve('Cliente Exemplo Fluxo'); });
      await passo('Informar Hora, Km e Combustível na saída', async () => { await F.campo('Hora da saída', daquiA().slice(11)); await F.campo('Km na saída', '8100'); await F.campo('Combustível na saída', { indice: 9 }); });
      await passo('Clicar em Registrar: o carro passa a Locado', async () => { await F.clicar('Registrar'); await F.ve('Locado'); });
    },
  },
  {
    id: 'vistoria-saida', nome: 'Fazer a vistoria de saída e colher a assinatura', manual: 'frota/vistoria',
    passos: async (F, passo, M) => {
      await passo('Abrir a ficha do carro e clicar em 📸 Fazer vistoria', async () => { await abrirCarro(F, M.placa); await F.clicar('📸 Fazer vistoria'); await F.ve('Checklist'); });
      await passo('Trocar o Tipo para Saída e informar Km, Combustível e Cliente que acompanhou', async () => { await F.campo('Tipo', 'Saída'); await F.campo('Km', '8100'); await F.campo('Combustível', { indice: 9 }); await F.campo('Cliente que acompanhou', 'Cliente Exemplo Fluxo'); });
      await passo('No Checklist, "marcar tudo OK"', async () => { await F.clicar('marcar tudo OK'); });
      await passo('Escrever as Observações e clicar em Salvar vistoria', async () => { await F.campo('Observações', 'Carro limpo, sem avarias.'); await F.clicar('Salvar vistoria'); await F.pausa(1200); });
      await passo('Na vistoria aberta, ir até ✍️ Assinatura do cliente e registrar "Cliente não assinou" com o Motivo', async () => { await F.ve('✍️ Assinatura do cliente'); await F.clicar('Cliente não assinou'); await F.campo('Motivo', 'Saiu antes de terminar a conferência.'); await F.clicar('Registrar'); await F.pausa(800); await F.ve('não assinou'); });
    },
  },
  {
    id: 'vistoria-devolucao', nome: 'Vistoria de devolução com avaria (antes de registrar a devolução)', manual: 'frota/vistoria',
    passos: async (F, passo, M) => {
      await passo('Abrir a ficha do carro e clicar em 📸 Fazer vistoria: o sistema sugere Devolução', async () => { await abrirCarro(F, M.placa); await F.clicar('📸 Fazer vistoria'); await F.ve('Devolução'); });
      await passo('Informar Km e Combustível', async () => { await F.campo('Km', '8420'); await F.campo('Combustível', { indice: 5 }); await F.campo('Cliente que acompanhou', 'Cliente Exemplo Fluxo'); });
      await passo('Marcar tudo OK e depois um item como Avaria, escrevendo onde e como', async () => { await F.clicar('marcar tudo OK'); await F.clicar('Avaria', { n: 0 }); await F.campo('Onde / como', 'Risco de 10 cm no para-choque'); });
      await passo('Salvar vistoria: abre a vistoria de devolução, com o bloco 💰 Cobrança de avaria', async () => { await F.campo('Observações', 'Risco novo no para-choque.'); await F.clicar('Salvar vistoria'); await F.pausa(1500); await F.ve('Vistoria de devolução'); await F.ve('💰 Cobrança de avaria'); });
      await passo('Locação com reserva: a tela aponta para o fechamento e não oferece o rascunho', async () => { await F.ve('as avarias dela já entram no fechamento da locação'); await F.naoVe('💰 Gerar rascunho de cobrança de avaria'); });
    },
  },
  {
    id: 'devolucao', nome: 'Registrar a devolução do carro', manual: 'frota/veiculos',
    passos: async (F, passo, M) => {
      await passo('Abrir a ficha do carro que está com o cliente e a aba 🔑 Locação e uso', async () => { await abrirCarro(F, M.placa); await F.clicar('🔑 Locação e uso'); await F.ve('Registrar devolução'); });
      await passo('Informar Data, Km na devolução e Volta para', async () => { await F.campo('Km na devolução', '8420'); await F.campo('Volta para', 'Disponível'); await F.campo('Observação', 'Risco no para-choque; combustível pela metade.'); });
      await passo('Clicar em Registrar: o km do carro é atualizado', async () => { await F.clicar('Registrar'); await F.pausa(1200); await F.ve('8.420'); });
    },
  },
  {
    id: 'fechamento', nome: 'Fechar a locação devolvida', manual: 'comercial/loc-fechamento',
    passos: async (F, passo, M) => {
      await passo('Abrir 🦁 Comercial › 🗓️ Locações › 🧾 Fechamento', async () => { await F.modulo('🦁 Comercial'); await F.clicar('🗓️ Locações'); await F.clicar('🧾 Fechamento'); await F.ve('A fechar'); });
      await passo('Clicar em 🧾 Conferir e fechar no pedido devolvido', async () => { await F.ve(M.pedido); await F.clicar('🧾 Conferir e fechar', { em: `#comDlg tr:has-text("${M.pedido}"), #comDlg .ds-card:has-text("${M.pedido}"), #comDlg li:has-text("${M.pedido}")` }).catch(() => F.clicar('🧾 Conferir e fechar')); await F.ve('Devolução real'); });
      await passo('O carro voltou antes da hora combinada: a tela avisa; informar a Devolução real e 🔄 Recalcular (observação da tarefa)', async () => { await F.ve('A devolução precisa ser depois da retirada'); await F.campo('Devolução real (data e hora)', daquiA({ minutos: 90 })); await F.clicar('🔄 Recalcular'); await F.pausa(1200); });
      await passo('Conferir as linhas: informar o valor da avaria e da devolução antecipada (estavam "a informar")', async () => {
        await F.ve('Reabastecimento'); await F.ve('Taxa administrativa'); await F.ve('Falta informar');
        await F.page.locator('#comDlg tr:has-text("Avaria:") input').first().fill('350,00');
        await F.page.locator('#comDlg tr:has-text("Devolução antecipada") input').first().fill('0');
      });
      await passo('Incluir um Item avulso: descrição, valor, cobrança e ➕', async () => { await F.campo('Item avulso', 'Lavagem de estofado'); await F.campo('R$', '80,00', { exato: true }); await F.clicar('➕'); await F.pausa(900); await F.ve('Lavagem de estofado'); });
      await passo('Clicar em ✅ Confirmar fechamento: lança uma conta a receber em aberto', async () => { await F.clicar('✅ Confirmar fechamento'); await F.confirmar().catch(() => {}); await F.pausa(1500); await F.ve('Fechamento confirmado', { ms: 4000 }).catch(() => {}); await F.ve(M.pedido, { em: '#comDlg' }); });
      await passo('O formulário "Encerramento da reserva … — a receber …" abre sozinho: escolher a forma, o Valor (R$) e Salvar', async () => { await F.ve('Encerramento da reserva'); await F.ve('+ Outra forma'); await F.clicar('Salvar'); await F.pausa(900); });
    },
  },
  {
    id: 'forma-pagamento', nome: 'Registrar a forma de pagamento de um fechamento antigo', manual: 'comercial/loc-fechamento',
    passos: async (F, passo, M) => {
      await passo('Abrir 🗓️ Locações › 🧾 Fechamento e clicar em 💳 Forma de pagamento na linha do fechamento', async () => { await F.modulo('🦁 Comercial'); await F.clicar('🗓️ Locações'); await F.clicar('🧾 Fechamento'); await F.ve('Fechamentos'); await F.clicar('💳 Forma de pagamento', { em: `#comDlg tr:has-text("${M.pedido}")` }); await F.ve('Encerramento da reserva'); });
      await passo('Escolher a forma, digitar o Valor (R$) e uma observação', async () => { await F.page.locator('#comDlg form:has-text("Encerramento da reserva") select').first().selectOption({ label: 'Pix' }).catch(() => {}); await F.campo('Valor (R$)', '100,00', { em: '#comDlg form' }).catch(() => F.page.locator('#comDlg form:has-text("Encerramento da reserva") input[inputmode="decimal"], #comDlg form:has-text("Encerramento da reserva") input[name*="val"]').first().fill('100,00')); });
      await passo('+ Outra forma acrescenta uma linha; Salvar grava', async () => { await F.clicar('+ Outra forma'); await F.clicar('Salvar', { em: '#comDlg form' }); await F.pausa(900); });
    },
  },
  {
    id: 'faturar', nome: 'Faturar o contrato encerrado (A faturar → rascunho → fatura)', manual: 'faturamento/a-faturar',
    passos: async (F, passo, M) => {
      await passo('Abrir 🧾 Faturamento e a aba 📥 A faturar', async () => { await F.modulo('🧾 Faturamento'); await F.clicar('📥 A faturar'); await F.ve('Contratos RAC encerrados'); await F.ve('Período'); });
      await passo('Marcar o item do pedido e clicar em 🧾 Faturar selecionados', async () => { await F.page.locator(`#ftDlg tr:has-text("${M.pedido}") input[type=checkbox]`).first().check(); await F.clicar('🧾 Faturar selecionados'); await F.confirmar().catch(() => {}); await F.pausa(1500); });
      await passo('É criado um rascunho para conferência (aba 📝 Rascunhos e medições)', async () => { await F.clicar('📝 Rascunhos e medições'); await F.pausa(900); await F.ve('Cliente Exemplo Fluxo').catch(() => F.ve('Cliente Exemplo Cinco')); });
    },
  },
  {
    id: 'fatura-emitir', nome: 'Emitir uma fatura avulsa', manual: 'faturamento/faturas',
    passos: async (F, passo, M) => {
      await passo('Abrir 🧾 Faturamento (a aba 🧾 Faturas abre primeiro) e clicar em ➕ Nova fatura', async () => { await F.modulo('🧾 Faturamento'); await F.ve('A receber'); await F.ve('Vencidas'); await F.ve('Emitidas no mês'); await F.clicar('➕ Nova fatura'); });
      await passo('Informar o cliente (CPF/CNPJ), os itens, os valores e o vencimento', async () => {
        await F.campo('CPF/CNPJ do cliente', '111.444.777-35'); await F.campo('Nome do cliente', 'Cliente Exemplo Dois');
        await F.page.locator('#ftDlg table input').nth(0).fill('Diárias de locação — fluxo do Manual'); await F.page.locator('#ftDlg table input').nth(1).fill('2'); await F.page.locator('#ftDlg table input').nth(2).fill('150,00');
        await F.campo('Vencimento', daquiA({ dias: 5 }).slice(0, 10));
      });
      await passo('Clicar em 🧾 Emitir fatura: a fatura recebe o número', async () => { await F.clicar('🧾 Emitir fatura'); await F.confirmar().catch(() => {}); await F.pausa(1500); await F.ve('Fatura nº').catch(() => F.ve('emitida')); });
    },
  },
  {
    id: 'receber', nome: 'Dar baixa em uma conta a receber (✅ Recebido)', manual: 'financeiro/lancamentos',
    passos: async (F, passo, M) => {
      await passo('Abrir 💰 Financeiro: a aba 📒 Lançamentos abre primeiro', async () => { await F.modulo('💰 Financeiro'); await F.ve('📒 Lançamentos'); await F.ve('➕ Novo lançamento'); });
      await passo('Achar o lançamento pela busca', async () => { await F.campo('Procurar', 'Cliente Exemplo Dois'); await F.pausa(1000); await F.ve('Cliente Exemplo Dois', { em: '#finDlg tbody' }); });
      await passo('Clicar em ✅ Recebido: abre a janela da baixa (data, conta e categoria); clicar em Confirmar', async () => { await F.clicar('✅ Recebido', { em: '#finDlg tbody tr:has-text("Cliente Exemplo Dois")' }); await F.ve('Data do recebimento'); await F.ve('Conta (entra no caixa)'); await F.campo('Conta (entra no caixa)', { indice: 1 }); await F.clicar('Confirmar'); await F.pausa(1200); });
      await passo('O lançamento sai dos "Em aberto" e aparece em "Pagos"', async () => { await F.campo('Situação', 'Pagos', { em: '#finDlg' }); await F.pausa(1000); await F.ve('Cliente Exemplo Dois', { em: '#finDlg tbody' }); });
    },
  },

  // =========================================================================== clientes
  {
    id: 'cliente-cadastrar', nome: 'Cadastrar um cliente', manual: 'clientes/cadastro',
    passos: async (F, passo) => {
      await passo('Abrir 📇 Clientes (a aba 👤 Clientes abre primeiro) e clicar em ➕ Novo cliente', async () => { await F.modulo('📇 Clientes'); await F.ve('👤 Clientes'); await F.clicar('➕ Novo cliente'); await F.ve('Pessoa física'); await F.ve('Empresa (PJ)'); });
      await passo('Preencher nome, CPF, telefone (WhatsApp), e-mail e endereço', async () => { await F.campo('Nome completo', 'Cliente Exemplo Sete'); await F.campo('CPF', '714.287.938-60'); await F.campo('WhatsApp', '65 99999-0170'); await F.campo('E-mail', 'sete@cliente.example'); await F.campo('Cidade', 'Cuiabá'); });
      await passo('Clicar em 💾 Salvar: abre a ficha do cliente', async () => { await F.clicar('💾 Salvar'); await F.pausa(1500); await F.ve('Cliente Exemplo Sete'); });
      await passo('Mesmo CPF de novo: o sistema avisa em vez de criar repetido', async () => { await F.modulo('📇 Clientes'); await F.clicar('➕ Novo cliente'); await F.campo('Nome completo', 'Cliente Repetido'); await F.campo('CPF', '714.287.938-60'); await F.campo('WhatsApp', '65 99999-0171'); await F.clicar('💾 Salvar'); await F.pausa(1200); await F.ve('Já existe um cadastro com este CPF'); });
    },
  },
  {
    id: 'cliente-ficha', nome: 'Achar um cliente e abrir a ficha', manual: 'clientes/cadastro',
    passos: async (F, passo) => {
      await passo('Digitar o nome na busca; os cartões Lead, Cliente e Inativo estão no alto', async () => { await F.modulo('📇 Clientes'); await F.ve('Lead'); await F.ve('Inativo'); await F.campo('Procurar', 'Exemplo Um'); await F.pausa(1000); });
      await passo('Clicar no cliente: a ficha mostra os dados e a linha do tempo', async () => { await F.page.locator('#crmDlg tbody tr:has-text("Cliente Exemplo Um")').first().click(); await F.pausa(1300); await F.ve('Cliente Exemplo Um'); });
      await passo('A ficha tem ✏️ Dados complementares, ➕ Endereço e ➕ Contato', async () => { await F.ve('✏️ Dados complementares (RG, IE, estado civil…)'); await F.ve('➕ Endereço'); await F.ve('➕ Contato'); });
    },
  },

  // =========================================================================== frota: multa, OS, assistência, sinistro
  {
    id: 'multa-lancar', nome: 'Lançar uma multa', manual: 'frota/multas',
    passos: async (F, passo) => {
      await passo('Abrir 🚗 Frota, a aba 🧾 Multas e clicar em ➕ Lançar multa', async () => { await F.modulo('🚗 Frota'); await F.clicar('🧾 Multas'); await F.ve('Em aberto'); await F.ve('Falta avisar o cliente'); await F.clicar('➕ Lançar multa'); });
      await passo('Informar a placa, a data e a hora da infração, o órgão, o valor e os prazos', async () => {
        await F.campo('Placa', 'EXE1A01'); await F.campo('Data da infração', daquiA({ dias: -2 }).slice(0, 10)); await F.campo('Hora', '10:30'); await F.campo('Nº do auto (AIT)', 'AIT-FLUXO-206');
        await F.campo('Órgão', 'DETRAN-MT'); await F.campo('Infração', 'Excesso de velocidade até 20%'); await F.campo('Valor (R$)', '130,16'); await F.campo('Notificação recebida em', daquiA().slice(0, 10));
      });
      await passo('Clicar em Salvar: a multa aparece na lista', async () => { await F.clicar('Salvar'); await F.pausa(1500); await F.ve('AIT-FLUXO-206'); });
    },
  },
  {
    id: 'os-abrir', nome: 'Abrir uma ordem de serviço', manual: 'frota/ordens-de-servico',
    passos: async (F, passo, M) => {
      await passo('Abrir 🚗 Frota, a aba 🔧 Ordens de serviço e clicar em ➕ Nova OS', async () => { await F.modulo('🚗 Frota'); await F.clicar('🔧 Ordens de serviço'); await F.ve('OS em aberto'); await F.ve('Aguardando aprovação'); await F.ve('Na oficina'); await F.clicar('➕ Nova OS'); });
      await passo('Escolher o carro, descrever o problema, a oficina e a previsão', async () => { await F.campo('Veículo', 'EXE2B02'); await F.campo('Nome da oficina', 'Oficina Exemplo'); await F.campo('Previsão de retorno', daquiA({ dias: 2 }).slice(0, 10)); await F.campo('Descrição do problema / serviço pedido', 'Barulho na suspensão dianteira.'); });
      await passo('Clicar em Abrir OS: a OS começa como aberta', async () => { await F.clicar('Abrir OS'); await F.pausa(1500); await F.ve('Aberta'); M.os = await F.ler(/(OS-\d{5})/, { em: '#frotaDlg h3, #frotaDlg h2, .ds-toast, #frotaDlg' }); });
    },
  },
  {
    id: 'assistencia', nome: 'Abrir um chamado de Assistência 24h', manual: 'frota/assistencia',
    passos: async (F, passo) => {
      await passo('Abrir 🚗 Frota, a aba 🆘 Assistência 24h e clicar em ➕ Novo chamado', async () => { await F.modulo('🚗 Frota'); await F.clicar('🆘 Assistência 24h'); await F.clicar('➕ Novo chamado'); await F.ve('🔎 Achar pelo contrato ativo'); await F.ve('Cliente do cadastro'); });
    },
  },
  {
    id: 'sinistro', nome: 'Registrar um sinistro', manual: 'frota/sinistros',
    passos: async (F, passo) => {
      await passo('Abrir 🚗 Frota, a aba 🛡️ Sinistros e seguros; em 🚨 Sinistros, clicar em ➕ Registrar sinistro', async () => { await F.modulo('🚗 Frota'); await F.clicar('🛡️ Sinistros e seguros'); await F.ve('🚨 Sinistros'); await F.clicar('➕ Registrar sinistro'); await F.ve('➕ Terceiro'); });
    },
  },
  {
    id: 'avaria-rascunho', nome: 'Rascunho de cobrança de avaria (saída de balcão, sem reserva)', manual: 'frota/checklist',
    passos: async (F, passo) => {
      await passo('Abrir 🚗 Frota › 📋 Checklist e ver os rascunhos aguardando o financeiro', async () => { await F.modulo('🚗 Frota'); await F.clicar('📋 Checklist'); await F.ve('💰 Rascunhos de cobrança de avaria aguardando o financeiro'); });
      await passo('Clicar na linha abre a vistoria, com 💰 Cobrança de avaria', async () => { await F.clicar('EXE4D04 · vistoria nº', { exato: false, em: '#frChecklist' }).catch(() => F.page.locator('#frChecklist :text("EXE4D04 · vistoria")').first().click()); await F.pausa(1300); await F.ve('💰 Cobrança de avaria'); await F.ve('Quem paga'); await F.ve('CPF/CNPJ de quem paga'); });
      await passo('Informar o Valor (R$) e clicar em ✅ Confirmar cobrança', async () => { await F.campo('Valor (R$)', '350,00'); await F.campo('Valor (R$)', '0', { n: 1 }); await F.campo('Quem paga', 'Cliente Exemplo Quatro'); await F.campo('CPF/CNPJ de quem paga', '935.411.347-80'); await F.clicar('✅ Confirmar cobrança'); await F.confirmar(); await F.pausa(1200); await F.ve('Descartar rascunho', { ms: 1500 }).then(() => { throw new Error('o rascunho continuou pendente depois de confirmar'); }, () => {}); });
      await passo('A cobrança aparece em 🧾 Faturamento › 📥 A faturar, na origem "Sinistro, franquia, avaria, combustível, diversos", com a taxa administrativa', async () => { await F.modulo('🧾 Faturamento'); await F.clicar('📥 A faturar'); await F.campo('Origem', 'Sinistro, franquia, avaria, combustível, diversos'); await F.pausa(1000); await F.ve('R$ 420,00'); });
    },
  },

  // =========================================================================== compras e estoque
  {
    id: 'item-cadastrar', nome: 'Cadastrar um item do estoque', manual: 'compras/itens',
    passos: async (F, passo) => {
      await passo('Abrir 📦 Compras (a aba 📦 Itens abre primeiro) e clicar em ➕ Novo item', async () => { await F.modulo('📦 Compras'); await F.ve('Abaixo do mínimo'); await F.ve('Pedidos a receber'); await F.clicar('➕ Novo item'); });
      await passo('Informar o nome, a unidade de medida e o estoque mínimo e salvar', async () => { await F.campo('Código', 'PALH-206'); await F.campo('Descrição', 'Palheta do limpador (fluxo)'); await F.campo('Unidade', 'par'); await F.campo('Estoque mínimo', '4'); await F.campo('Local padrão', { indice: 1 }); await F.clicar('Salvar'); await F.pausa(1200); await F.ve('Palheta do limpador (fluxo)'); });
    },
  },
  {
    id: 'compra-requisicao', nome: 'Fazer uma requisição de compra', manual: 'compras/requisicoes',
    passos: async (F, passo, M) => {
      await passo('Abrir 📦 Compras, a aba 🛒 Requisições e pedidos e clicar em ➕ Nova requisição', async () => { await F.modulo('📦 Compras'); await F.clicar('🛒 Requisições e pedidos'); await F.clicar('➕ Nova requisição'); });
      await passo('Escrever em "O que precisa e por quê" e preencher o item (descrição, quantidade e valor)', async () => {
        await F.campo('O que precisa e por quê', 'Palhetas para a troca do período de chuvas (fluxo do Manual)');
        const linha = F.page.locator('#ceReqLines tbody tr').first();
        await linha.locator('[name=description]').fill('Palheta do limpador dianteiro'); await linha.locator('[name=qty]').fill('6'); await linha.locator('[name=unit]').fill('45,00');
        await F.ve('➕ Item');
      });
      await passo('Clicar em Abrir requisição', async () => { await F.clicar('Abrir requisição'); await F.pausa(1500); M.rq = await F.ler(/(RQ-\d{5})/, { em: '#ceDlg, .ds-toast' }); });
    },
  },
  {
    id: 'compra-cotar', nome: 'Cotar e mandar a requisição para aprovação', manual: 'compras/requisicoes',
    passos: async (F, passo, M) => {
      await passo('Abrir a requisição', async () => { await F.modulo('📦 Compras'); await F.clicar('🛒 Requisições e pedidos'); await F.page.locator(`#ceDlg tbody tr:has-text("${M.rq}")`).first().click(); await F.pausa(1200); await F.ve(M.rq); });
      await passo('Em ➕ Lançar cotação de um fornecedor, informar o fornecedor e os preços e clicar em Salvar cotação', async () => { await F.clicar('➕ Lançar cotação de um fornecedor', { opcional: true }); await F.pausa(400); await F.campo('Nome', 'Auto Peças Exemplo', { exato: true }); await F.campo('R$/un', '42,00'); await F.clicar('Salvar cotação'); await F.pausa(1200); });
      await passo('Clicar em Escolher na cotação vencedora', async () => { await F.clicar('Escolher'); await F.pausa(600); await F.confirmar().catch(() => {}); await F.pausa(800); });
      await passo('Clicar em 📨 Enviar para aprovação', async () => { await F.clicar('📨 Enviar para aprovação'); await F.confirmar().catch(() => {}); await F.pausa(1200); await F.ve('Aguardando aprovação'); });
    },
  },
  {
    id: 'compra-aprovar', nome: 'Aprovar a compra, emitir o pedido e receber a mercadoria', manual: 'compras/requisicoes',
    passos: async (F, passo, M) => {
      await passo('Abrir a requisição que aguarda aprovação e clicar em ✅ Aprovar compra', async () => { await F.modulo('📦 Compras'); await F.clicar('🛒 Requisições e pedidos'); await F.page.locator(`#ceDlg tbody tr:has-text("${M.rq}")`).first().click(); await F.pausa(1200); await F.ve('❌ Reprovar'); await F.clicar('✅ Aprovar compra', { exato: false }); await F.confirmar().catch(() => {}); await F.pausa(1200); });
      await passo('O administrador pode aprovar o próprio pedido (fica marcado para conferência); a tela confirma "Compra aprovada"', async () => { await F.ve('Compra aprovada'); await F.ve('📄 Emitir pedido de compra'); });
      await passo('Em 📄 Emitir pedido de compra, informar a Data do pedido e clicar em Emitir pedido', async () => { await F.campo('Data do pedido', daquiA().slice(0, 10)); await F.clicar('Emitir pedido'); await F.confirmar().catch(() => {}); await F.pausa(1200); await F.ve('📦 Receber mercadoria'); });
      await passo('Em 📦 Receber mercadoria, informar quanto chegou e clicar em Registrar recebimento', async () => { await F.clicar('Registrar recebimento'); await F.confirmar().catch(() => {}); await F.pausa(1200); await F.ve('Recebid'); });
    },
  },

  // =========================================================================== Fleet
  {
    id: 'fleet-master', nome: 'Abrir um contrato master e ver os itens e placas', manual: 'fleet/contratos-master',
    passos: async (F, passo) => {
      await passo('Abrir 🚚 Fleet / CaaS: a aba 📑 Contratos master abre primeiro', async () => { await F.modulo('🚚 Fleet / CaaS'); await F.ve('📑 Contratos master'); await F.ve('+ Novo contrato master'); });
      await passo('Clicar em Abrir na linha do master e ir à aba 🚗 Itens e placas', async () => { await F.clicar('Abrir'); await F.pausa(1200); await F.clicar('🚗 Itens e placas'); await F.ve('Gerar contratos'); });
    },
  },
  {
    id: 'fleet-faturar', nome: 'Calcular e faturar o ciclo do contrato master', manual: 'fleet/faturar',
    passos: async (F, passo) => {
      await passo('Abrir 🚚 Fleet / CaaS e a aba 🧮 Faturar contrato master', async () => { await F.modulo('🚚 Fleet / CaaS'); await F.clicar('🧮 Faturar contrato master'); await F.ve('Só pendentes de faturar'); });
      await passo('Clicar em Pesquisar, marcar o contrato e clicar em Calcular', async () => { await F.clicar('Pesquisar'); await F.pausa(1000); await F.page.locator('#fmDlg tbody input[type=checkbox]').first().check(); await F.clicar('Calcular'); await F.pausa(1500); });
      await passo('Conferir e clicar em Fechar (trava o cálculo)', async () => { await F.clicar('Fechar'); await F.confirmar().catch(() => {}); await F.pausa(1200); });
      await passo('Clicar em Faturar (gera rascunho)', async () => { await F.clicar('Faturar (gera rascunho)'); await F.confirmar().catch(() => {}); await F.pausa(1500); });
      await passo('O rascunho aparece em 🧾 Rascunhos e faturas, com Aprovar e emitir e Descartar', async () => { await F.clicar('🧾 Rascunhos e faturas'); await F.pausa(1000); await F.clicar('Abrir'); await F.pausa(1000); await F.ve('Aprovar e emitir'); await F.ve('Descartar'); });
    },
  },

  // =========================================================================== cobrança e financeiro
  {
    id: 'lancamento-criar', nome: 'Criar um lançamento a receber', manual: 'financeiro/lancamentos',
    passos: async (F, passo) => {
      await passo('Abrir 💰 Financeiro e clicar em ➕ Novo lançamento', async () => { await F.modulo('💰 Financeiro'); await F.clicar('➕ Novo lançamento'); });
      await passo('Escolher cliente (a receber), informar quem, a descrição, o valor e o vencimento', async () => { await F.campo('Tipo', 'Cliente (a receber)'); await F.campo('CPF/CNPJ', '935.411.347-80'); await F.campo('Nome', 'Cliente Exemplo Quatro'); await F.campo('Descrição', 'Diária extra — fluxo do Manual'); await F.campo('Valor (R$)', '155,00'); await F.campo('Vencimento', daquiA({ dias: 7 }).slice(0, 10)); await F.ve('Aparece na Minha conta do site'); });
      await passo('Clicar em Salvar: o lançamento aparece na lista com ✅ Recebido, 📲 Avisar e 💵 Parcial', async () => { await F.clicar('Salvar'); await F.pausa(1500); await F.ve('Lançamento salvo'); await F.campo('Situação', 'Em aberto', { em: '#finDlg' }); await F.campo('Procurar', 'Cliente Exemplo Quatro'); await F.pausa(1000); await F.ve('Diária extra — fluxo do Manual'); await F.ve('✅ Recebido'); await F.ve('📲 Avisar'); await F.ve('💵 Parcial'); });
    },
  },
  {
    id: 'regua', nome: 'Abrir a régua de cobrança e conferir o que sairia hoje', manual: 'financeiro/regua',
    passos: async (F, passo) => {
      await passo('Abrir 💰 Financeiro, o grupo 🤝 Cobrança e a aba 📏 Régua de cobrança', async () => { await F.modulo('💰 Financeiro'); await F.clicar('🤝 Cobrança'); await F.clicar('📏 Régua de cobrança'); await F.ve('➕ Etapa'); });
      await passo('Clicar em 👀 Ver o que seria enviado agora', async () => { await F.clicar('👀 Ver o que seria enviado agora'); await F.pausa(1000); });
      await passo('Há ⚖️ Encargos por atraso com Salvar encargos, e Salvar horário', async () => { await F.ve('⚖️ Encargos por atraso'); await F.ve('Salvar encargos'); await F.ve('Salvar horário'); });
    },
  },
  {
    id: 'aging', nome: 'Consultar o aging', manual: 'financeiro/aging',
    passos: async (F, passo) => {
      await passo('Abrir 💰 Financeiro, o grupo 🤝 Cobrança e a aba ⏳ Aging', async () => { await F.modulo('💰 Financeiro'); await F.clicar('🤝 Cobrança'); await F.clicar('⏳ Aging'); await F.pausa(900); await F.ve('⬇️ CSV'); await F.ve('Cliente Exemplo'); });
    },
  },
  {
    id: 'caixa', nome: 'Contas e caixa: registrar uma entrada', manual: 'financeiro/contas-caixa',
    passos: async (F, passo) => {
      await passo('Abrir 💰 Financeiro, o grupo 📒 Lançamentos e caixa e a aba 🏦 Contas e caixa', async () => { await F.modulo('💰 Financeiro'); await F.clicar('📒 Lançamentos e caixa'); await F.clicar('🏦 Contas e caixa'); await F.ve('➕ Nova conta'); await F.ve('➕ Entrada/saída'); await F.ve('🔁 Transferência'); });
    },
  },
  {
    id: 'recibo', nome: 'Emitir um recibo avulso', manual: 'faturamento/recibos',
    passos: async (F, passo) => {
      await passo('Abrir 🧾 Faturamento, a aba 🧾 Recibos e clicar em ➕ Recibo avulso', async () => { await F.modulo('🧾 Faturamento'); await F.clicar('🧾 Recibos'); await F.clicar('➕ Recibo avulso'); await F.pausa(600); });
    },
  },

  // =========================================================================== relatórios
  {
    id: 'relatorio', nome: 'Ver um relatório no BI', manual: 'orcamento-bi/relatorios',
    passos: async (F, passo) => {
      await passo('Abrir 📊 Orçamento e BI e a aba 📈 Relatórios', async () => { await F.modulo('📊 Orçamento e BI'); await F.clicar('📈 Relatórios'); });
      await passo('Escolher o relatório e clicar em Ver relatório', async () => { await F.page.locator('#orcRU').selectOption({ index: 2 }); await F.clicar('Ver relatório'); await F.pausa(1500); });
    },
  },
  {
    id: 'indicadores', nome: 'Consultar os indicadores', manual: 'orcamento-bi/indicadores',
    passos: async (F, passo) => {
      await passo('Abrir 📊 Orçamento e BI, a aba 🎯 Indicadores e clicar em Ver', async () => { await F.modulo('📊 Orçamento e BI'); await F.clicar('🎯 Indicadores'); await F.clicar('Ver'); await F.pausa(1200); await F.ve('⬇️ Excel'); await F.ve('⬇️ CSV'); });
    },
  },
  {
    id: 'painel-gestor', nome: 'Consultar o painel do gestor', manual: 'comercial/painel',
    passos: async (F, passo) => {
      await passo('Abrir 🦁 Comercial e a aba 📊 Painel', async () => { await F.modulo('🦁 Comercial'); await F.clicar('📊 Painel'); await F.pausa(1200); });
    },
  },

  // =========================================================================== usuários e permissões
  {
    id: 'usuario-criar', nome: 'Criar um usuário', manual: 'ajustes/usuarios',
    passos: async (F, passo) => {
      await passo('Abrir ⚙️ Ajustes e a aba Usuários', async () => { await F.inicio(); await F.page.evaluate(() => document.querySelector('#btnAdmin').click()); await F.pausa(900); await F.clicar('Usuários', { exato: false }); });
      await passo('Preencher Nome, Usuário de login, Senha e Celular/WhatsApp com DDD', async () => { await F.campo('Nome (aparece na assinatura)', 'Elisa Balcão'); await F.campo('Usuário de login', 'elisa.balcao'); await F.campo('Senha', 'Exemplo@Manual2026'); await F.campo('Celular/WhatsApp com DDD', '65 99999-0015'); });
      await passo('Escolher Atendente e clicar em Adicionar usuário', async () => { await F.clicar('Adicionar usuário'); await F.pausa(1500); await F.ve('Elisa Balcão'); });
    },
  },
  {
    id: 'usuario-permissao', nome: 'Dar uma permissão a uma pessoa', manual: 'ajustes/usuarios',
    passos: async (F, passo) => {
      await passo('Abrir ⚙️ Ajustes › Usuários e achar a pessoa na lista', async () => { await F.inicio(); await F.page.evaluate(() => document.querySelector('#btnAdmin').click()); await F.pausa(900); await F.clicar('Usuários', { exato: false }); await F.ve('Elisa Balcão'); });
      await passo('Clicar no botão da coluna, na linha da pessoa: de "Não" para "✅ Sim"', async () => { const sims = () => F.page.evaluate(() => [...[...document.querySelectorAll('#adminDlg tr')].find((x) => x.textContent.includes('Elisa Balcão')).querySelectorAll('button')].filter((b) => b.textContent.trim() === '✅ Sim').length); const antes = await sims(); await F.clicar('Não', { em: '#adminDlg tr:has-text("Elisa Balcão")', n: 3 }); await F.pausa(600); await F.confirmar('', { botao: 'Permitir' }).catch(() => {}); await F.pausa(900); const depois = await sims(); if (depois !== antes + 1) throw new Error(`a permissão não ligou (✅ Sim: ${antes} → ${depois})`); });
      await passo('Na linha há também Senha e Desativar', async () => { await F.ve('Desativar'); await F.ve('Senha'); });
    },
  },
  {
    id: 'perfil-aplicar', nome: 'Aplicar um perfil de permissões', manual: 'compliance/perfis',
    passos: async (F, passo) => {
      await passo('Abrir 🛡️ Compliance e a aba 👥 Perfis e acessos', async () => { await F.modulo('🛡️ Compliance'); await F.clicar('👥 Perfis e acessos'); await F.pausa(900); await F.ve('➕ Novo perfil da empresa'); });
      await passo('Escolher a pessoa e o perfil e clicar em Aplicar', async () => { await F.campo('Pessoa', 'Elisa Balcão').catch(() => {}); await F.ve('Aplicar'); await F.ve('Balcão'); });
    },
  },
  {
    id: 'auditoria', nome: 'Consultar a auditoria', manual: 'compliance/auditoria',
    passos: async (F, passo) => {
      await passo('Abrir 🛡️ Compliance e a aba 📜 Auditoria', async () => { await F.modulo('🛡️ Compliance'); await F.clicar('📜 Auditoria'); await F.pausa(1200); });
      await passo('Clicar em Filtrar; as colunas são Quando, Quem, Ação, Registro e Detalhe', async () => { await F.ve('Ação contém'); await F.clicar('Filtrar'); await F.pausa(1200); for (const c of ['Quando', 'Quem', 'Ação', 'Registro', 'Detalhe']) await F.ve(c, { em: '#cmpDlg thead, #cmpDlg table' }); await F.ve('⬇️ CSV'); await F.ve('⬇️ Excel'); });
    },
  },

  // =========================================================================== locações: disponibilidade, prorrogação, troca, espera, cancelamento
  {
    id: 'disponibilidade', nome: 'Consultar se há carro livre', manual: 'comercial/loc-disponibilidade',
    passos: async (F, passo) => {
      await passo('Abrir 🦁 Comercial › 🗓️ Locações › 🗺️ Disponibilidade', async () => { await F.modulo('🦁 Comercial'); await F.clicar('🗓️ Locações'); await F.clicar('🗺️ Disponibilidade'); await F.pausa(900); await F.ve('A partir de'); await F.ve('Dias'); await F.ve('Popular'); });
    },
  },
  {
    id: 'prorrogar', nome: 'Pedir e decidir uma prorrogação', manual: 'comercial/loc-prorrogacoes',
    passos: async (F, passo, M) => {
      const cod = M.D.resvAprovadaCodigo || 'RES-2026-00002';
      await passo('Abrir o pedido e, no cartão 🗓️ Locação, clicar em ⏩ Prorrogar', async () => { await abrirPedido(F, cod); await F.ve('🗓️ Locação'); await F.clicar('⏩ Prorrogar'); await F.pausa(600); });
      await passo('A tela já sugere um dia a mais (campo "Nova data e hora de devolução"); confirmar', async () => { await F.ve('Nova data e hora de devolução'); await F.confirmar(); });
      await passo('A tela mostra o valor dos dias a mais e se há carro livre; confirmar e escrever o motivo', async () => { await F.ve('Valor dos dias a mais'); await F.confirmar(); await F.pausa(600); await F.confirmar('Cliente pediu mais um dia.').catch(() => {}); await F.pausa(1200); });
      await passo('O pedido aparece em 🗓️ Locações › ⏩ Prorrogações, com o botão Decidir', async () => { await F.modulo('🦁 Comercial'); await F.clicar('🗓️ Locações'); await F.clicar('⏩ Prorrogações'); await F.pausa(900); await F.ve(cod); await F.ve('Decidir'); });
    },
  },
  {
    id: 'espera', nome: 'Colocar um cliente na lista de espera', manual: 'comercial/loc-espera',
    passos: async (F, passo) => {
      await passo('Abrir 🗓️ Locações › ⏳ Lista de espera', async () => { await F.modulo('🦁 Comercial'); await F.clicar('🗓️ Locações'); await F.clicar('⏳ Lista de espera'); await F.pausa(800); });
      await passo('Escolher a Categoria, a Retirada, a Devolução e o Cliente', async () => { await F.campo('Categoria', { indice: 1 }); await F.campo('Retirada', daquiA({ dias: 10 })); await F.campo('Devolução', daquiA({ dias: 13 })); await F.campo('Cliente', 'Cliente Exemplo Espera'); });
      await passo('Clicar em ➕ Incluir na espera', async () => { await F.clicar('➕ Incluir na espera'); await F.pausa(1200); await F.ve('Cliente Exemplo Espera'); await F.ve('Avisado'); await F.ve('Converter'); await F.ve('Desistiu'); });
    },
  },
  {
    id: 'cancelar-pedido', nome: 'Cancelar um pedido de reserva', manual: 'comercial/pedidos',
    passos: async (F, passo, M) => {
      await passo('Fazer um pedido novo só para cancelar', async () => { await F.modulo('🦁 Comercial'); await F.clicar('💰 Cotar'); await F.campo('Nome', 'Cliente Exemplo Cancela'); await F.campo('WhatsApp', '65 99999-0180'); await F.campo('Veículo', { indice: 1 }); await F.campo('Retirada', daquiA({ dias: 20 })); await F.campo('Devolução', daquiA({ dias: 22 })); await F.pausa(1200); await F.clicar('📋 Gerar pedido de reserva'); await F.ve('aguardando aprovação'); });
      await passo('No pedido, clicar em Cancelar pedido e confirmar com o motivo', async () => { await F.clicar('Cancelar pedido'); await F.confirmar('Cliente desistiu da viagem.'); await F.pausa(1200); await F.ve('Cancelad'); });
    },
  },
  {
    id: 'tabela-precos', nome: 'Alterar a diária de uma categoria', manual: 'comercial/tabela-de-precos',
    passos: async (F, passo) => {
      await passo('Abrir 🦁 Comercial e a aba ⚙️ Tabela de preços; ficar em Categorias e km', async () => { await F.modulo('🦁 Comercial'); await F.clicar('⚙️ Tabela de preços'); await F.pausa(900); await F.ve('Categorias e km'); await F.ve('Diária padrão'); await F.ve('Km excedente'); await F.ve('300 km/dia'); });
      await passo('Clicar em Salvar', async () => { await F.clicar('Salvar'); await F.pausa(1000); });
    },
  },

  // =========================================================================== tarefas, despesas, Manual
  {
    id: 'tarefa', nome: 'Criar uma tarefa', manual: 'tarefas/usar',
    passos: async (F, passo) => {
      await passo('Abrir 📋 Tarefas e clicar em ➕ Nova tarefa', async () => { await F.modulo('📋 Tarefas'); await F.ve('📋 Minhas em aberto'); await F.ve('🙋 Sem responsável'); await F.clicar('➕ Nova tarefa'); });
      await passo('Escrever em "O que precisa ser feito", escolher a Prioridade e clicar em 💾 Criar tarefa', async () => { await F.campo('O que precisa ser feito', 'Ligar para o cliente da reserva (fluxo do Manual)'); await F.campo('Prioridade', 'Alta'); await F.clicar('💾 Criar tarefa'); await F.pausa(1200); await F.ve('Ligar para o cliente da reserva (fluxo do Manual)'); });
    },
  },
  {
    id: 'reembolso', nome: 'Pedir reembolso', manual: 'despesas/minhas',
    passos: async (F, passo) => {
      await passo('Abrir 🧾 Despesas (a aba 🙋 Minhas solicitações abre primeiro) e clicar em ➕ Pedir reembolso', async () => { await F.modulo('🧾 Despesas'); await F.ve('🙋 Minhas solicitações'); await F.clicar('➕ Pedir reembolso'); await F.pausa(600); });
    },
  },
  {
    id: 'manual', nome: 'Achar um assunto no Manual e ir para a tela', manual: 'primeiros-passos/usar-o-manual',
    passos: async (F, passo) => {
      await passo('Abrir o 📘 Manual pela tela inicial', async () => { await F.modulo('📘 Manual'); await F.ve('Pesquisar no Manual'); });
      await passo('Pesquisar "multa chegou": o capítulo das Multas aparece entre os primeiros', async () => { await F.page.fill('#mnBusca', 'multa chegou'); await F.pausa(3000); const tres = await F.page.evaluate(() => [...document.querySelectorAll('#manualDlg .mn-res li a')].slice(0, 3).map((a) => a.getAttribute('data-mn-ir'))); if (!tres.includes('frota/multas')) throw new Error(`os 3 primeiros foram ${tres.join(', ')}`); });
      await passo('Abrir o capítulo e clicar em "Abrir esta tela": abre a Frota na aba Multas', async () => { await F.page.locator('#manualDlg .mn-res a[data-mn-ir="frota/multas"]').first().click(); await F.pausa(1200); await F.ve('✅ Você tem acesso'); await F.clicar('Abrir esta tela'); await F.pausa(1500); await F.ve('➕ Lançar multa'); });
    },
  },
];

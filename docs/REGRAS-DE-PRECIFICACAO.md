# Regras de precificação — LION PRICE

Código: `src/lion/pricing.js` (cálculo) e `src/lion/catalog.js` (cadastro). Testes: `test/pricing.test.js`.

**Princípios**
- O preço é calculado **sempre no servidor**, a partir do cadastro. Valores enviados pelo navegador são ignorados.
- Todos os valores são guardados em **centavos (inteiros)**. Arredondamento: meio para cima, só no desconto e na proteção.
- O mesmo motor serve a todos os canais (painel, Lion, site).

## Fórmula

```
Locação       = diária × n
Quilometragem = preço do pacote (por dia) × n
Desconto %    = D(n) = mínimo(2 × (n − 1), 62)
Desconto R$   = (Locação + Quilometragem) × D(n)
Proteção      = valor médio de mercado × taxa diária × n     ← sem desconto
Adicionais    = valor × (n se for "por dia") × quantidade    ← sem desconto
TOTAL         = Locação + Quilometragem − Desconto + Proteção + Adicionais
```

`n` = número de diárias. Com data e hora de retirada e devolução, cada período de 24h, ou fração, conta uma diária (mínimo 1).

## Desconto progressivo

| Diárias | 1 | 2 | 3 | 4 | 5 | 10 | 20 | 31 | 32+ |
|---|---|---|---|---|---|---|---|---|---|
| Desconto | 0% | 2% | 4% | 6% | 8% | 18% | 38% | 60% | **62%** |

O desconto incide **somente** sobre locação + quilometragem. Nunca sobre proteções, taxas, entrega, retirada, motorista ou outros adicionais. A empresa pode configurar um teto menor (`max_discount_pct`), nunca maior que 62%.

## Quilometragem

| Pacote | Franquia |
|---|---|
| 1 km/dia | 1 × n km |
| 100 km/dia | 100 × n km |
| 300 km/dia | 300 × n km (ex.: 5 dias = 1.500 km) |
| 1.000 km/dia | 1.000 × n km |
| Livre | sem limite, **só com 3 diárias ou mais**, cobrada pela tarifa do pacote de 1.000 km/dia |

O preço de cada pacote é **por dia** e cadastrado por categoria. Um veículo pode ter preço próprio, que prevalece sobre o da categoria. O km excedente é informativo na proposta.

## Proteções Bronze, Prata e Ouro

| Plano | Taxa de referência |
|---|---|
| Bronze | 0,10% do valor do veículo ao dia |
| Prata | 0,115% ao dia |
| Ouro | 0,13% ao dia |

A taxa é guardada em ppm (partes por milhão): 0,10% = 1000. O sistema recusa taxas fora da faixa comercial da empresa, que por padrão vai de 0,10% a 0,13% (`protection_min_ppm` e `protection_max_ppm`). Cada plano tem campos para coberturas, franquia, exclusões e condições contratuais.

> ⚖️ As proteções não são classificadas como seguro. A estrutura contratual precisa de validação jurídica e regulatória antes de ser oferecida.

## Tarifas semanais e mensais

Ficam no cadastro do veículo **como referência** e não entram no cálculo. **Decisão:** usar diária × n com o desconto progressivo, que já reduz o preço em períodos longos. Aplicar também uma tarifa semanal ou mensal daria dois descontos sobre o mesmo período. Para usar as tarifas no cálculo no futuro, a regra precisa ser definida (por exemplo, "o menor entre os dois") e testada.

## Exemplo verificado (teste de navegador)

Fiat Mobi, diária R$ 150, 300 km/dia a R$ 40/dia, 5 diárias, Prata 0,115%, valor de mercado R$ 70.000, taxa administrativa R$ 50:

```
Locação          150 × 5  = R$   750,00
Km 300/dia        40 × 5  = R$   200,00  (franquia 1.500 km)
Desconto 8% de 950        = −R$   76,00
Subtotal                  = R$   874,00
Prata 70.000 × 0,115% × 5 = R$   402,50  (sem desconto)
Taxa administrativa       = R$    50,00  (sem desconto)
TOTAL                     = R$ 1.326,50
```

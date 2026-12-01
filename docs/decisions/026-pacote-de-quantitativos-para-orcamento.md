# ADR-026 — Pacote de quantitativos para orçamento (ponte com o InfoCustos, etapa 1)

- Status: Aceita
- Data: 2026-11-30
- Relacionada: ADR-009 (revisões), ADR-025; plataforma: DWG Quant → EAP Quantitativos → InfoCustos

## Contexto
O EAP Quantitativos não tem preço, custo nem BDI (regra 1). O orçamento é feito no InfoCustos, que já importa uma
"planilha orçamentária": títulos (linhas sem quantidade) viram etapas e subetapas pela numeração da coluna Item, e linhas
com quantidade viram itens, ligados às composições e insumos da base pelo código de origem. O InfoCustos tem só dois
níveis (etapa e subetapa); a EAP pode ter vários.

## Decisão
- Novo relatório `budget-package` ("Planilha para orçamento"), **só de revisão emitida**: o orçamento sempre aponta
  para quantidades congeladas (R00, R01…), nunca para o estado em edição.
- Colunas: Item · Código · Descrição · Unidade · Quantidade · Item da EAP · Chave EAP. As cinco primeiras são
  reconhecidas pelo importador do InfoCustos sem configuração; as duas últimas dão o rastreio.
- Estrutura: etapa = agrupador de 1º nível da EAP; subetapa = cada item quantificável da EAP, com o caminho abaixo da
  etapa ("Torre A › Estrutura › 1º pavimento › Estrutura de concreto armado"); itens = serviços do item da EAP, com
  a quantidade consolidada da revisão (inclusive repetição por tipologia). Itens soltos na raiz vão para "Serviços
  gerais". Quantidade zero não sai (o importador a leria como título).
- Ligação por **código do serviço**, nunca por nome; a chave `itemDaEAP:serviço` (ids estáveis) fica na planilha para a
  atualização automática da etapa 4.
- Nenhuma coluna de preço/custo/BDI; o teste da API garante que a planilha não tem nenhuma.
- Montagem pura em `packages/domain/src/io/budget-package.ts`.

## Verificação
- Ensaio com o importador real do InfoCustos (repositório `infocustos-civil`, servidor local): cabeçalho e as cinco
  colunas reconhecidos automaticamente; orçamento criado com 1 etapa, 2 subetapas e 4 itens com as quantidades exatas
  da R00; serviços repetidos nas duas torres viraram um só insumo na base, pelo código.

## Consequências
+ Primeira ponte funcionando sem mudar o InfoCustos.
+ De-para de preço fica no InfoCustos: uma composição própria com o código de origem do serviço (ex.: EST.001) é
  encontrada antes do insumo pelo importador dele.
− Importar uma nova revisão no InfoCustos cria outro orçamento (o importador dele não atualiza orçamentos); a atualização
  item a item pela chave é a etapa 4 (API "revisão emitida → orçamento").
− Sem preço ligado, os itens entram como insumos da base própria com custo zero até o de-para ser feito.

## Adendo (2026-12-01) — botão "Abrir no InfoCustos"
- O endereço do InfoCustos é configuração da organização (Administração → Integrações; só administradores; auditado;
  If-Match). Só `https://` (ou `http://localhost` em desenvolvimento), sem usuário/senha no endereço — validado no
  contrato e por CHECK no banco.
- Na revisão emitida, "Abrir no InfoCustos" baixa a planilha da revisão e abre `…/#/importar` numa aba nova
  (`noopener noreferrer`; o link abre no próprio clique, sem bloqueio de pop-up). Nada é enviado ao InfoCustos e
  nada nele muda: a pessoa solta o arquivo na importação dele. O login dele continua separado.

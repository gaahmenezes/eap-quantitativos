# ADR-027 — Levantamentos do DWG (ponte DWG Quant → EAP Quantitativos, etapa 2)

- Status: Aceita
- Data: 2026-12-01
- Relacionada: ADR-020/021 (fichas e quadros: medições de origem), ADR-025 (atualização por versão nova), ADR-026

## Contexto
O DWG Quant (projeto `quantitativos-dwg`) mede comprimento, área e contagem por seleção num DWG/DXF, inteiramente no
navegador, e salva os itens num `.json` (`formato: "quantitativos-dwg/levantamento"`, `versao: 1`) com o nome do
desenho e a impressão digital SHA-256 do arquivo. Os valores ficam **na unidade do desenho**, sem dizer qual é (a
conversão para metro é escolhida só na hora de mostrar). Itens podem guardar a regra (camada × tipo) para serem
refeitos numa revisão nova do desenho; o "Aplicar modelo" recria os itens com os mesmos nomes e ids novos.
O DWG Quant é GPL-3.0 (LibreDWG): integramos por arquivo, sem embutir o código dele.

## Decisão
- Nova origem de medição **Levantamento do DWG** (`dwg_takeoff`), no mesmo padrão de fichas e quadros: a medição guarda
  `takeoffId` + `takeoffKey` (uma origem por medição, imutável, uma ativa por item — CHECK, gatilho e índice parcial) e o
  método `DWG`; só o levantamento revisa essas medições (409 `DWG_OWNED` na edição manual).
- O `.json` é lido no navegador pelo domínio (`packages/domain/src/dwg/takeoff.ts`) e só os campos que medem e
  identificam vão para a API (sem faixas de seleção nem pontos); a API valida de novo pelo contrato.
- A **unidade do desenho** (m, cm, mm) é escolhida na importação e pode ser corrigida depois; a conversão é decimal
  (comprimento × fator, área × fator², contagem sem conversão) e depois para a unidade do serviço (mesma grandeza;
  serviço de outra grandeza é recusado).
- **Destino por item** (item quantificável da EAP × serviço × local); itens sem destino não são lançados e são contados;
  destino pela metade bloqueia o lançamento.
- Lançar usa a sincronização genérica (`owned.ts`): cria, revisa só quando muda (valor, unidade, desenho) e arquiva o que
  saiu ou mudou de destino; vínculo serviço × item da EAP criado e auditado.
- Memória de cálculo: levantamento, desenho, impressão digital, item, regra/seleção, valor na unidade do desenho e a
  conversão até o resultado.
- **Revisão nova do desenho**: importar o `.json` novo no mesmo levantamento; itens casados pelo id e, sem ele, pelo nome;
  os casados mantêm chave e destino; prévia com novos, alterados (campo antes → depois), retirados e destinos perdidos.
  Bloqueio otimista (If-Match). O relançamento revisa as medições com histórico.

## Consequências
+ Medidas do desenho entram no EAP com rastreio até o arquivo de origem e atualizam pela revisão do desenho sem retrabalho.
+ Sem acoplamento de código com o DWG Quant (licença e ciclos de versão independentes).
− A unidade do desenho depende do usuário; sugestão para o DWG Quant: gravar no `.json` a unidade escolhida
  (`fator`), e então o EAP a usaria por padrão.
− Item renomeado entre revisões, sem o mesmo id, entra como novo + retirado (a prévia avisa e mostra destinos perdidos).

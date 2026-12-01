# 🌱 Guia de Popular o Banco de Dados

## 📦 Instalação

Primeiro, instale a biblioteca Faker:

```powershell
npm install --save-dev @faker-js/faker
```

## 🚀 Como Executar

### Opção 1: Popular do Zero

Apaga cadastros, entradas, veículos e agendamentos e popula de novo. Mantém usuários e
seções de destino. Digite o nome do banco (`POSTGRES_DB`) para confirmar:

```bash
CONFIRMA_APAGAR=<nome do banco> npx tsx prisma/seed-faker.js --reset
```

### Opção 2: Popular um banco vazio

```bash
npx tsx prisma/seed-faker.js
```

Em um banco que já tem cadastros, o script recusa sem `--reset`.

## 📊 O Que Será Criado?

| Entidade | Quantidade | Descrição |
| --- | --- | --- |
| **Usuários** | 4 | s2, guarda, scmt, sfpc (só os que não existirem) |
| **Militares** | 4 | Um com carro, um dentro há mais de 24h, um inativo, um com pendências |
| **Permissionários** | 4 | Dois dentro, um que já saiu, um não autorizado |
| **Não autorizados** | 4 | Um deles é permissionário com carro |
| **Visitantes** | 4 | De carro dentro, a pé dentro, já saiu, veio duas vezes |
| **Agendamentos** | 4 | Vencido, hoje, amanhã, em 3 dias |
| **Veículos** | 9 | Um por situação: normal, sem dono, inativo, cadastro antigo, CNH pendente |

## 🔐 Credenciais Geradas

Todos com a senha `teste123`: `s2` (S2), `guarda` (Guarda), `scmt` (Scmt), `sfpc` (SFPC).

## 📈 Métricas do Prometheus

Com esses dados, você terá métricas interessantes:

```promql
# Total de entradas nos últimos 30 dias
sum(increase(entries_total[30d]))

# Pessoas dentro do quartel
sum(increase(entries_total[24h])) - sum(increase(exits_total[24h]))

# Entradas por tipo
sum by (type) (entries_total)
```

## 🧹 Limpar Apenas Dados (Manter Schema)

Se quiser apagar apenas os dados sem resetar as migrações:

```powershell
# PowerShell
node -e "import('c:/Users/joaop/projects/controle-visitantes-estacionamento/backend/prisma/clear-data.js')"
```

Crie o arquivo `prisma/clear-data.js`:

```javascript
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function clear() {
  console.log("🧹 Limpando dados...");

  await prisma.entry.deleteMany();
  await prisma.mission.deleteMany();
  await prisma.driver.deleteMany();
  await prisma.viatura.deleteMany();
  await prisma.pessoaNaoAutorizada.deleteMany();
  await prisma.permissionario.deleteMany();
  await prisma.vehicles.deleteMany();
  await prisma.user.deleteMany();

  console.log("✅ Dados limpos!");
}

clear().finally(() => prisma.$disconnect());
```

## ⚠️ Avisos Importantes

1. **Não execute em produção!** Este script é apenas para desenvolvimento
2. **Backup**: Faça backup antes de usar `migrate reset`
3. **CPF/RG**: São números aleatórios, não são validados
4. **Imagens**: O script não cria imagens, apenas deixa os campos vazios

## 🐛 Troubleshooting

### Erro: CPF duplicado

- Normal! O script ignora e tenta novamente
- Pode acontecer com números aleatórios

### Erro: Foreign key constraint

- Certifique-se que as migrations estão atualizadas:

```powershell
npx prisma migrate deploy
```

### Banco não está vazio após reset

- Verifique se há conexões abertas:

```powershell
# Parar containers Docker
docker-compose down

# Resetar novamente
npx prisma migrate reset --force
```

## 📚 Referências

- [Faker.js Documentation](https://fakerjs.dev/)
- [Prisma Seeding](https://www.prisma.io/docs/guides/database/seed-database)
- [Locale PT-BR](https://fakerjs.dev/guide/localization.html)

---

**Pronto para testar!** 🚀

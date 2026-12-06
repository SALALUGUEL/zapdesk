FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
# Roda os testes automáticos ANTES de publicar: se algum falhar, a imagem não é criada
# e a versão que já está no ar continua funcionando.
COPY test ./test
RUN node --test test/*.test.js && rm -rf test /tmp/zapdesk-*
ENV NODE_ENV=production DATA_DIR=/app/data PORT=3000
EXPOSE 3000
CMD ["node", "src/server.js"]

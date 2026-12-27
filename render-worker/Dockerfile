FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server.mjs ./

ENV NODE_ENV=production
EXPOSE 10000

CMD ["node", "--expose-gc", "server.mjs"]

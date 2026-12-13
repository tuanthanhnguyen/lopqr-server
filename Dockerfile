FROM node:24-slim
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build && npm test
ENV HOST=0.0.0.0
EXPOSE 10000
CMD ["node", "portable/server.mjs"]

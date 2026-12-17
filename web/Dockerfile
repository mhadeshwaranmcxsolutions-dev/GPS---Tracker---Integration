# Used only for testing on your laptop. In production the website runs on Vercel.
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY views ./views
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]

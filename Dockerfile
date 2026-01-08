# BCH Prediction Market - Multi-stage Dockerfile

# =============================================================================
# Base stage with dependencies
# =============================================================================
FROM node:20-alpine AS base
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .

# =============================================================================
# Frontend build stage
# =============================================================================
FROM base AS frontend-builder
ARG VITE_WALLETCONNECT_PROJECT_ID
ARG VITE_ORDERBOOK_API
ARG VITE_COORDINATOR_API
ENV VITE_WALLETCONNECT_PROJECT_ID=$VITE_WALLETCONNECT_PROJECT_ID
ENV VITE_ORDERBOOK_API=$VITE_ORDERBOOK_API
ENV VITE_COORDINATOR_API=$VITE_COORDINATOR_API
RUN npm run build

# =============================================================================
# Production frontend (nginx)
# =============================================================================
FROM nginx:alpine AS frontend
COPY --from=frontend-builder /app/dist /usr/share/nginx/html
RUN printf 'server {\n\
    listen 80;\n\
    root /usr/share/nginx/html;\n\
    location / {\n\
        try_files $uri $uri/ /index.html;\n\
    }\n\
}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 80

# =============================================================================
# Backend services (coordinator & orderbook)
# =============================================================================
FROM base AS backend
EXPOSE 3002 3003
CMD ["npx", "tsx", "src/coordinator/server.ts"]

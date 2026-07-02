FROM nginx:1.25-alpine

# Remove default config
RUN rm /etc/nginx/conf.d/default.conf

# Copy MTI config
COPY nginx.conf /etc/nginx/nginx.conf

# Create certs directory (populated at runtime via volume or secrets manager)
RUN mkdir -p /etc/nginx/certs

EXPOSE 80 443

CMD ["nginx", "-g", "daemon off;"]

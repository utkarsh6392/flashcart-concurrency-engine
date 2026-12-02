FROM nginx:1.27-alpine

RUN apk add --no-cache libcap \
    && setcap 'cap_net_bind_service=+ep' /usr/sbin/nginx \
    && mkdir -p /var/cache/nginx /var/log/nginx /tmp/nginx \
    && chown -R nginx:nginx /var/cache/nginx /var/log/nginx /etc/nginx /usr/share/nginx/html /tmp/nginx

COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --chown=nginx:nginx frontend/ /usr/share/nginx/html/

EXPOSE 80

USER nginx

CMD ["nginx", "-g", "daemon off;"]
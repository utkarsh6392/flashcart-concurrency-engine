FROM alpine:3.20

RUN apk add --no-cache postgresql16-client tzdata

COPY backup.sh /usr/local/bin/backup.sh
RUN sed -i 's/\r$//' /usr/local/bin/backup.sh && chmod +x /usr/local/bin/backup.sh

CMD ["/usr/local/bin/backup.sh"]
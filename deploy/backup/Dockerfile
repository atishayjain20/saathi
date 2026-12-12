# pg_dump 16 (same major version as the database) plus the AWS CLI, which also talks to Cloudflare R2.
FROM postgres:16-alpine
RUN apk add --no-cache aws-cli
COPY backup.sh /usr/local/bin/backup.sh
USER postgres
ENTRYPOINT ["backup.sh"]
CMD ["loop"]

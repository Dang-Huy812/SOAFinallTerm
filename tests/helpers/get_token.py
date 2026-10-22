import sys, json, urllib.request

def get_token(username, password):
    url = 'http://localhost:8080/api/auth/login'
    data = json.dumps({"username": username, "password": password}).encode('utf-8')
    req = urllib.request.Request(url, data=data, method='POST')
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req) as resp:
            body = resp.read().decode('utf-8')
            obj = json.loads(body)
            token = obj.get('token')
            if token:
                print(token)
            else:
                print('No token in response', file=sys.stderr)
                sys.exit(1)
    except urllib.error.HTTPError as e:
        err = e.read().decode('utf-8')
        print(f'HTTPError {e.code}: {err}', file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f'Error: {e}', file=sys.stderr)
        sys.exit(1)

if __name__ == '__main__':
    if len(sys.argv) != 3:
        print('Usage: get_token.py <username> <password>', file=sys.stderr)
        sys.exit(1)
    get_token(sys.argv[1], sys.argv[2])

# Festa Junina · Unidade Betim

## Iniciar no Windows

1. Extraia o ZIP para uma pasta onde você possa salvar arquivos.
2. Com o Python 3.9 ou superior instalado, abra **Iniciar Festa Junina.cmd**. Se a página abrir antes de o servidor iniciar, atualize o navegador. O endereço é [http://127.0.0.1:8765](http://127.0.0.1:8765).
3. Crie a primeira conta de administrador no computador que executa o sistema. A senha deve ter pelo menos 10 caracteres.
4. Mantenha a janela do servidor aberta durante o uso. Os dados ficam no arquivo festa-junina.sqlite3, criado na mesma pasta. Para copiar o banco como backup, encerre o servidor antes de fazer a cópia.

## Operar

- Em **Cadastros**, o administrador adiciona e corrige turmas, configura o peso de referência em kg de cada item, define quantos pontos ele vale e cria contas de operador.
- Em **Novo lançamento**, escolha a data, a turma e um ou mais itens. Informe todos os pesos em kg, com vírgula decimal se necessário. Confira os pontos antes de salvar.
- A **Classificação** soma os lançamentos de cada turma e ordena as duas categorias por pontos. Clique na linha de uma turma para ver seus lançamentos e o total individual. Turmas empatadas recebem a mesma posição. A tela aberta atualiza a cada 15 segundos e a classificação aparece imediatamente após salvar no próprio navegador.
- O **Histórico** permite filtrar fichas por data e turma. Para corrigir uma ficha salva, o administrador pode excluí-la e a equipe pode registrá-la novamente. Revisões na regra de um item valem para novos lançamentos.

## Referências do material de Betim

As turmas e as três conversões de peso da página 2 vêm cadastradas. Tampinhas valem 9.120 pontos por kg, lacres valem 30 pontos por 0,0003 kg e latinhas valem 3.500,08 pontos por kg. Os pontos históricos da planilha ficaram fora desta apuração. A ficha diária da página 3 orientou os campos do histórico.

O cálculo multiplica o peso registrado em kg pelos pontos de referência e divide pelo peso de referência em kg. Os pontos de cada item são arredondados a seis casas decimais antes da soma.

## Usar em computadores diferentes

Após criar o administrador localmente, encerre o servidor e execute `py -3 app.py --host 0.0.0.0` na pasta extraída. Na rede local da escola, os operadores podem abrir o endereço IP do computador servidor na porta 8765 e usar as contas criadas pelo administrador. O serviço embutido usa HTTP e foi preparado para execução local. Use uma rede interna confiável para esse modo.
